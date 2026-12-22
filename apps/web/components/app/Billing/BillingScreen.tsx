'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import { getNavItem } from '@/lib/app-nav';
import { OPEN_PAY_PLAN_EVENT, requestOrgSummaryRefresh } from '@/lib/billingEvents';
import PageHeader from '../PageHeader/PageHeader';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import { useOrgInfo } from '../useOrgInfo';
import PlanCard from './PlanCard';
import UsageCard from './UsageCard';
import { canBuyMessageAddons } from '@gensmart/shared';
import AddonsCard from './AddonsCard';
import InvoicesCard from './InvoicesCard';
import ChangePlanDialog from './ChangePlanDialog';
import ParentPlanCard from './ParentPlanCard';
import FamilyBreakdownCard from './FamilyBreakdownCard';
import { startTrialFromReturn } from './checkoutReturn';
import { breakdownRows, checkoutValue, formatInvoiceAmount, formatOrgDate, isPlanName, parentPlanView, planLabel, toInterval, type AddonKey, type CheckoutResponse, type Interval, type PlanName, type UsageData } from './billingFormat';
import type { Invoice, SubscriptionData } from './types';
import styles from './BillingScreen.module.css';
import { track, trackStartTrialOnce } from '@/lib/analytics';
import { markUrlClean } from '@/lib/consent-store';
import { withGaClientId } from '@/lib/ga-client-id';

/** Reintentos al volver de Stripe si el webhook todavía no llegó (ms desde la vuelta). */
const WEBHOOK_RETRIES_MS = [3000, 10000];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Plan y facturación (web-57). Lo mismo que la pantalla vieja (suscripción, uso, facturas, volver de
 * Stripe con `?success=1`, `?pay=1`, `?addon_success=1`, `?cancelled=1` y `OPEN_PAY_PLAN_EVENT`)
 * con el diseño nuevo, permisos por rol y el caso del webhook que llega tarde.
 */
export default function BillingScreen() {
  const { t, language } = useTranslation();
  const { user, refreshUser } = useAuth();
  const org = useOrgInfo();
  const timeZone = org?.timeZone;
  const nav = getNavItem('billing');
  // La API: checkout, portal, facturas y paquetes son de owner y admin; suscripción y uso, de todos.
  const canManage = user?.role === 'owner' || user?.role === 'admin';

  const [subscription, setSubscription] = useState<SubscriptionData | null>(null);
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loadingSub, setLoadingSub] = useState(true);
  const [loadingUsage, setLoadingUsage] = useState(true);
  const [loadingInvoices, setLoadingInvoices] = useState(true);
  const [isManaging, setIsManaging] = useState(false);
  const [modal, setModal] = useState<{ initialPlan: PlanName | null } | null>(null);
  const [upgradeLoading, setUpgradeLoading] = useState(false);
  const [keepingPlan, setKeepingPlan] = useState(false);
  const [addonLoading, setAddonLoading] = useState<AddonKey | null>(null);
  const [toast, setToast] = useState<ToastData | null>(null);
  const notify = useCallback((text: string, action?: ToastData['action']) => setToast({ id: Date.now(), text, ...(action ? { action } : {}) }), []);
  const changePlanRef = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const loadSubscription = useCallback(async (): Promise<SubscriptionData | null> => {
    const sub = await api.get<SubscriptionData>('/api/billing/subscription').catch(() => null);
    if (sub && alive.current) setSubscription(sub);
    if (alive.current) setLoadingSub(false);
    return sub;
  }, []);

  const loadUsage = useCallback(async () => {
    const u = await api.get<UsageData>('/api/billing/usage').catch(() => null);
    if (u && alive.current) setUsage(u);
    if (alive.current) setLoadingUsage(false);
  }, []);

  const loadInvoices = useCallback(async () => {
    if (!canManage) return;
    const r = await api.get<{ invoices: Invoice[] }>('/api/billing/invoices').catch(() => null);
    if (r && alive.current) setInvoices(r.invoices);
    if (alive.current) setLoadingInvoices(false);
  }, [canManage]);

  /** Las tres en paralelo, como antes. Devuelve la suscripción recargada. */
  const loadData = useCallback(async (): Promise<SubscriptionData | null> => {
    const [sub] = await Promise.all([loadSubscription(), loadUsage(), loadInvoices()]);
    return sub;
  }, [loadSubscription, loadUsage, loadInvoices]);

  const openPlanModal = useCallback((initialPlan: PlanName | null) => setModal({ initialPlan }), []);

  // web-57b: la carga inicial es una sola promesa. La reusan `?success=1` y `?pay=1` (antes pedían todo
  // otra vez) y el modo estricto de React no la repite al volver a ejecutar el efecto.
  const firstLoad = useRef<Promise<SubscriptionData | null> | null>(null);
  const loadOnce = useCallback(() => {
    if (!firstLoad.current) firstLoad.current = loadData();
    return firstLoad.current;
  }, [loadData]);

  useEffect(() => {
    void loadOnce();
  }, [loadOnce]);

  // La franja de prueba (o el aviso de suspendida) pide pagar estando ya en esta pantalla.
  useEffect(() => {
    function onOpenPayPlan() {
      if (subscription?.internal) return;
      openPlanModal(!subscription?.subscriptionId && isPlanName(subscription?.plan) ? subscription.plan : null);
    }
    window.addEventListener(OPEN_PAY_PLAN_EVENT, onOpenPayPlan);
    return () => window.removeEventListener(OPEN_PAY_PLAN_EVENT, onOpenPayPlan);
  }, [subscription?.plan, subscription?.subscriptionId, subscription?.internal, openPlanModal]);

  // Vuelta de Stripe y enlaces con parámetros (una sola vez al montar).
  const handledParams = useRef(false);
  // web-66b: `?promo=` (código de Stripe de la barra de Navidad) viaja al checkout; la API lo valida.
  // Sin él, la API usa el que la organización guardó al registrarse.
  const checkoutPromo = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (handledParams.current) return;
    handledParams.current = true;
    const params = new URLSearchParams(window.location.search);
    checkoutPromo.current = params.get('promo')?.trim() || undefined;
    const clean = () => window.history.replaceState({}, '', '/dashboard/billing');

    if (params.get('success') === '1') {
      // web-67/web-73: `start_trial` una vez por sesión de Stripe. web-76: solo con `trial=1` (la sesión
      // difirió el cobro); con `trial=0` Stripe cobró y el `purchase` lo manda la API por el webhook.
      const startTrial = startTrialFromReturn(window.location.search);
      if (startTrial) trackStartTrialOnce(startTrial);
      clean();
      markUrlClean();
      // El webhook borra trial_ends_at: se refresca la sesión y el shell (franja de prueba).
      void refreshUser();
      requestOrgSummaryRefresh();
      void (async () => {
        let sub = await loadOnce();
        // Webhook pendiente: se vuelve a pedir a los 3 s y a los 10 s, avisando al shell cada vez.
        let elapsed = 0;
        for (const at of WEBHOOK_RETRIES_MS) {
          if (sub?.subscriptionId || !alive.current) break;
          await wait(at - elapsed);
          elapsed = at;
          sub = await loadSubscription();
          requestOrgSummaryRefresh();
          if (sub?.subscriptionId) {
            void refreshUser();
            void loadInvoices();
          }
        }
        if (!alive.current) return;
        if (!sub?.subscriptionId) notify(t('billing.toast.paymentPending'));
        // web-73: si ya está cancelada no se anuncia un primer cobro
        else if (sub.firstChargeAt && sub.cancelAtPeriodEnd) notify(t('billing.toast.canceledNoCharge', { date: formatOrgDate(sub.cancelAt ?? sub.firstChargeAt, timeZone, language) }));
        else if (sub.firstChargeAt) notify(t('billing.toast.paidDeferred', { date: formatOrgDate(sub.firstChargeAt, timeZone, language) }));
        else notify(t('billing.toast.paidNow'));
      })();
    } else if (params.get('pay') === '1') {
      // Desde la franja de prueba o el aviso de suspendida: el modal con el plan actual elegido.
      clean();
      void loadOnce().then((sub) => {
        if (sub?.internal) return;
        openPlanModal(!sub?.subscriptionId && isPlanName(sub?.plan) ? sub.plan : null);
      });
    } else if (params.get('addon_success') === '1') {
      clean();
      notify(t('billing.toast.addonPurchased'));
      requestOrgSummaryRefresh();
      // Los mensajes extra los acredita el webhook: se vuelve a pedir el uso a los 3 s y a los 10 s.
      void (async () => {
        let elapsed = 0;
        for (const at of WEBHOOK_RETRIES_MS) {
          await wait(at - elapsed);
          elapsed = at;
          if (!alive.current) return;
          await loadUsage();
          requestOrgSummaryRefresh();
        }
      })();
    } else if (params.get('cancelled') === '1') {
      clean();
    }
    // Solo al montar, como antes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleManage() {
    setIsManaging(true);
    try {
      const { url } = await api.post<{ url: string }>('/api/billing/create-portal');
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : t('billing.toast.portalFailed'));
    } finally {
      setIsManaging(false);
    }
  }

  /** Recarga todo después de un cambio de plan (plan, uso, facturas, sesión y franja). */
  function refreshAfterChange() {
    void loadData();
    void refreshUser();
    requestOrgSummaryRefresh();
  }

  function openInvoice(url: string | null) {
    if (url) window.open(url, '_blank', 'noopener');
  }

  async function handleUpgrade(plan: PlanName, interval: Interval, prorationDate?: number) {
    setUpgradeLoading(true);
    try {
      const result = await api.post<CheckoutResponse>('/api/billing/create-checkout', {
        plan,
        interval,
        ...(prorationDate ? { prorationDate } : {}),
        ...(checkoutPromo.current ? { promo: checkoutPromo.current } : {}),
        // web-73: client_id de GA4 (solo con consentimiento de analítica) para el `purchase` del servidor
        ...withGaClientId(),
      });
      if ('url' in result) {
        if (result.url) {
          track('begin_checkout', checkoutValue(plan, interval));
          window.location.href = result.url;
        }
        return;
      }
      setModal(null);
      switch (result.result) {
        case 'upgraded':
          // web-87: el pago pasó y el plan nuevo ya está activo
          notify(t('billing.toast.upgraded', { plan: planLabel(result.plan), amount: formatInvoiceAmount(result.amountPaid, result.currency, language) }));
          break;
        case 'requires_action': {
          // 3-D Secure: el banco confirma el pago en la factura de Stripe; el plan cambia cuando se pague
          const url = result.hostedInvoiceUrl;
          openInvoice(url);
          notify(t('billing.toast.upgradeNeedsAuth', { plan: planLabel(result.plan) }), url ? { label: t('billing.toast.completePayment'), run: () => openInvoice(url) } : undefined);
          break;
        }
        case 'payment_failed':
          notify(t('billing.toast.upgradeDeclined', { plan: planLabel(result.plan) }), { label: t('billing.toast.updateCard'), run: () => void handleManage() });
          break;
        case 'scheduled':
          notify(t('billing.toast.downgradeScheduled', {
            plan: planLabel(result.plan),
            date: formatOrgDate(result.effectiveAt, timeZone, language),
            current: planLabel(currentPlan),
          }));
          break;
        case 'unchanged':
          notify(t('billing.toast.planUnchanged'));
          break;
        default:
          // Cambio inmediato en la prueba de Stripe (sin cobro hoy)
          notify(t('billing.toast.planUpdated'));
      }
      refreshAfterChange();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : t('billing.toast.checkoutFailed'));
    } finally {
      setUpgradeLoading(false);
    }
  }

  /** web-87: "Mantener mi plan actual" cancela el cambio a un plan inferior programado. */
  async function handleKeepPlan() {
    setKeepingPlan(true);
    try {
      await api.post('/api/billing/cancel-scheduled-change');
      notify(t('billing.toast.keptPlan', { plan: planLabel(currentPlan) }));
      refreshAfterChange();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : t('billing.toast.keepPlanFailed'));
    } finally {
      setKeepingPlan(false);
    }
  }

  async function handleBuyAddon(addon: AddonKey) {
    setAddonLoading(addon);
    try {
      const { url } = await api.post<{ url: string }>('/api/billing/addon', { addon });
      window.location.href = url;
    } catch (err) {
      notify(err instanceof ApiError ? err.message : t('billing.toast.checkoutFailed'));
      setAddonLoading(null);
    }
  }

  const currentPlan: PlanName = isPlanName(subscription?.plan) ? subscription.plan : 'solo';
  const hasSubscription = !!subscription?.subscriptionId;
  // web-88: cuenta interna de GenSmart (sin cobro): sin cambio de plan ni paquetes; las facturas viejas se ven
  const internal = subscription?.internal === true;
  // web-60: una subcuenta usa el plan de su madre (sin pagos, paquetes ni facturas)
  const parentView = parentPlanView(usage, org?.parent ?? null, org?.plan);
  const breakdown = breakdownRows(usage);

  if (parentView) {
    return (
      <>
        <PageHeader title={t(nav.labelKey)} subtitle={t(nav.subtitleKey)} />
        <div className={styles.body}>
          <div className={styles.grid}>
            <div className={styles.col}>
              <ParentPlanCard
                view={parentView}
                orgName={org?.name ?? ''}
                canSwitch={org?.parent?.canSwitch === true}
                loadingUsage={loadingUsage}
              />
            </div>
            <div className={styles.col}>
              <UsageCard usage={usage} loading={loadingUsage} />
            </div>
          </div>
        </div>
        <InboxToast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  return (
    <>
      <PageHeader title={t(nav.labelKey)} subtitle={t(nav.subtitleKey)} />
      <div className={styles.body}>
        <div className={styles.grid}>
          <div className={styles.col}>
            <PlanCard
              subscription={subscription}
              loading={loadingSub}
              timeZone={timeZone}
              canManage={canManage && !!org}
              isManaging={isManaging}
              onManage={() => void handleManage()}
              onChangePlan={() => openPlanModal(null)}
              onPayPlan={() => openPlanModal(currentPlan)}
              onKeepPlan={() => void handleKeepPlan()}
              keepingPlan={keepingPlan}
              onCompletePayment={openInvoice}
              changePlanRef={changePlanRef}
            />
            <UsageCard usage={usage} loading={loadingUsage} />
            {breakdown && <FamilyBreakdownCard rows={breakdown} />}
          </div>
          <div className={styles.col}>
            {/* web-65: con el plan interno `partner` no hay paquetes de mensajes (vuelven con un plan pagado) */}
            {!internal && canBuyMessageAddons(subscription?.plan ?? org?.plan) && (
              <AddonsCard canBuy={canManage && !!org} loading={addonLoading} onBuy={(a) => void handleBuyAddon(a)} />
            )}
            <InvoicesCard invoices={invoices} loading={loadingInvoices} canSee={canManage} timeZone={timeZone} />
          </div>
        </div>
      </div>

      {modal && canManage && !internal && (
        <ChangePlanDialog
          currentPlan={currentPlan}
          currentInterval={hasSubscription ? toInterval(subscription?.interval) : null}
          chargesNow={hasSubscription && subscription?.status !== 'trialing' && !subscription?.firstChargeAt}
          firstChargeAt={hasSubscription ? (subscription?.firstChargeAt ?? null) : null}
          initialPlan={modal.initialPlan}
          hasSubscription={hasSubscription}
          trialEndsAt={hasSubscription ? null : (subscription?.trialEndsAt ?? null)}
          hasCoexistence={subscription?.hasCoexistence ?? false}
          usage={usage}
          timeZone={timeZone}
          loading={upgradeLoading}
          returnFocusRef={changePlanRef}
          onClose={() => setModal(null)}
          onSelect={(plan, interval) => void handleUpgrade(plan, interval)}
        />
      )}
      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}
