'use client';

import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { AlertTriangle, Check } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxDialog from '../Inbox/InboxDialog';
import InboxButton from '../Inbox/InboxButton';
import { includesList } from './billingFormat';
import {
  INTERVALS,
  PLAN_ORDER,
  changeKind,
  downgradeOverages,
  formatCount,
  formatInvoiceAmount,
  isLockedOption,
  formatOrgDate,
  formatUsd,
  intervalDiscount,
  monthlyEquivalent,
  planLabel,
  planPrice,
  summaryCase,
  type ChangePreview,
  type Interval,
  type PlanName,
  coexistenceWarning,
  type UsageData,
} from './billingFormat';
import styles from './ChangePlanDialog.module.css';

interface Props {
  currentPlan: PlanName;
  /** web-87: ciclo de la suscripción (null sin suscripción). */
  currentInterval: Interval | null;
  /** web-87: suscripción pagando (no en la prueba de Stripe): subir cobra hoy y bajar se programa. */
  chargesNow: boolean;
  /** Pagó durante la prueba: el primer cobro (ya será del plan nuevo). */
  firstChargeAt: string | null;
  /** Plan elegido al abrir (por ejemplo, "Pagar el plan" durante la prueba). */
  initialPlan: PlanName | null;
  /** Con suscripción de Stripe; sin ella, el plan actual también se puede pagar. */
  hasSubscription: boolean;
  /** Fin de la prueba de GenSmart (null sin prueba o con suscripción). */
  trialEndsAt: string | null;
  /** web-101: hay un número de WhatsApp en modo coexistencia en la cuenta. */
  hasCoexistence?: boolean;
  usage: UsageData | null;
  timeZone: string | undefined;
  loading: boolean;
  /** Si quien abrió el diálogo ya no está, el foco vuelve aquí ("Cambiar de plan"). */
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onSelect: (plan: PlanName, interval: Interval, prorationDate?: number) => void;
}

type PreviewState = { key: string; status: 'error' } | { key: string; status: 'ready'; data: ChangePreview };

/** El plan más elegido, como antes. */
const POPULAR: PlanName = 'pro';

/** Cambiar de plan (web-57, `Cambiar.dc.html`): 4 planes, 3 ciclos, aviso al bajar y resumen antes de confirmar. */
export default function ChangePlanDialog({
  currentPlan,
  currentInterval,
  chargesNow,
  firstChargeAt,
  initialPlan,
  hasSubscription,
  trialEndsAt,
  hasCoexistence = false,
  usage,
  timeZone,
  loading,
  returnFocusRef,
  onClose,
  onSelect,
}: Props) {
  const { t, language } = useTranslation();
  const [interval, setInterval] = useState<Interval>(currentInterval ?? 'monthly');
  const [selected, setSelected] = useState<PlanName | null>(initialPlan);
  const [openedAt] = useState(() => Date.now());
  const [preview, setPreview] = useState<PreviewState | null>(null);

  const summary = summaryCase(hasSubscription, trialEndsAt, openedAt);
  const overages = selected ? downgradeOverages(usage, selected) : [];
  const cycleName = (i: Interval) => t(`billing.currentPlan.cycleName.${i}`);
  const current = { plan: currentPlan, interval: currentInterval };
  const kind = selected ? changeKind(chargesNow, current, { plan: selected, interval }) : null;
  const previewKey = selected ? `${selected}:${interval}` : '';

  // web-87: el monto exacto de hoy (subir) o la fecha de corte (bajar), de Stripe, antes de confirmar
  useEffect(() => {
    if (!selected || (kind !== 'upgrade' && kind !== 'downgrade')) return;
    let live = true;
    const key = `${selected}:${interval}`;
    api
      .post<ChangePreview>('/api/billing/preview-change', { plan: selected, interval })
      .then((data) => live && setPreview({ key, status: 'ready', data }))
      .catch(() => live && setPreview({ key, status: 'error' }));
    return () => {
      live = false;
    };
  }, [selected, interval, kind]);

  const ready = preview?.key === previewKey && preview.status === 'ready' ? preview.data : null;
  const previewLoading = (kind === 'upgrade' || kind === 'downgrade') && preview?.key !== previewKey;
  const previewFailed = (kind === 'upgrade' || kind === 'downgrade') && preview?.key === previewKey && preview.status === 'error';

  let summaryText: string | null = null;
  let confirmText = selected
    ? t(hasSubscription ? 'billing.upgrade.upgradeTo' : 'billing.upgrade.payPlan', { plan: planLabel(selected) })
    : t('billing.upgrade.selectPlan');
  if (selected) {
    const price = t('billing.upgrade.billedAs', {
      price: formatUsd(planPrice(selected, interval), language),
      per: t(`billing.currentPlan.per.${interval}`),
    });
    if (kind === 'upgrade' || kind === 'downgrade') {
      if (previewFailed) summaryText = t('billing.upgrade.previewFailed');
      else if (!ready) summaryText = t('billing.upgrade.previewLoading');
      else if (ready.direction === 'upgrade') {
        const amount = formatInvoiceAmount(ready.amountDue, ready.currency, language);
        summaryText = t('billing.upgrade.chargeNow', { to: planLabel(selected), cycle: cycleName(interval), price, amount });
        confirmText = t('billing.upgrade.payAndUpgrade', { amount, plan: planLabel(selected) });
      } else if (ready.direction === 'downgrade') {
        const date = formatOrgDate(ready.effectiveAt, timeZone, language);
        summaryText = t('billing.upgrade.downgradeOn', { plan: planLabel(selected), cycle: cycleName(interval), price, date, current: planLabel(currentPlan) });
        confirmText = t('billing.upgrade.scheduleChange', { plan: planLabel(selected), date });
      }
    } else if (summary.kind === 'prorated') {
      // Con suscripción en la prueba de Stripe (pagó en la prueba de GenSmart): cambio inmediato, sin cobro hoy
      summaryText = firstChargeAt
        ? t('billing.upgrade.trialChange', {
            from: planLabel(currentPlan),
            to: planLabel(selected),
            cycle: cycleName(interval),
            price,
            date: formatOrgDate(firstChargeAt, timeZone, language),
          })
        : t('billing.upgrade.prorated', { from: planLabel(currentPlan), to: planLabel(selected), cycle: cycleName(interval), price });
    } else if (summary.kind === 'endsTrial') {
      // web-92: pagar en la prueba cobra hoy y termina la prueba
      summaryText = t('billing.upgrade.chargedTodayEndsTrial');
    } else {
      summaryText = t('billing.upgrade.chargedToday');
    }
  }
  const canConfirm = !!selected && kind !== 'unchanged' && !previewLoading && !previewFailed;

  return (
    <InboxDialog
      title={t('billing.upgrade.title')}
      onClose={onClose}
      xxl
      fullOnMobile
      returnFocusRef={returnFocusRef}
      footer={
        <div className={styles.footer}>
          {summaryText && (
            <p className={styles.summary} aria-live="polite">
              {summaryText}
            </p>
          )}
          <div className={styles.footerActions}>
            <InboxButton onClick={onClose}>{t('billing.upgrade.cancel')}</InboxButton>
            <InboxButton
              variant="primary"
              loading={loading}
              disabled={!canConfirm}
              onClick={() => selected && onSelect(selected, interval, ready?.direction === 'upgrade' ? ready.prorationDate : undefined)}
            >
              {confirmText}
            </InboxButton>
          </div>
        </div>
      }
    >
      <p className={styles.lead}>{t('billing.upgrade.choosePlan')}</p>

      <div className={styles.cycles} role="group" aria-label={t('billing.upgrade.cycleLabel')}>
        {INTERVALS.map((i) => {
          const off = intervalDiscount(i);
          return (
            <button
              key={i}
              type="button"
              className={styles.cycle}
              aria-pressed={interval === i}
              onClick={() => {
                setInterval(i);
                // web-87: el plan y ciclo actuales no se eligen
                if (selected && isLockedOption(hasSubscription, current, selected, i)) setSelected(null);
              }}
              data-autofocus={interval === i ? '' : undefined}
            >
              {t(`billing.cycle.${i}`)}
              {off !== null && <span className={styles.off}>{t('billing.cycle.discount', { n: off })}</span>}
            </button>
          );
        })}
      </div>

      <ul className={styles.plans} aria-label={t('billing.upgrade.plansLabel')}>
        {PLAN_ORDER.map((plan) => {
          const isCurrent = plan === currentPlan;
          // Con suscripción, el plan y ciclo actuales no se vuelven a elegir (otro ciclo sí, web-87); sin ella,
          // sí (pagar el plan actual).
          const locked = isLockedOption(hasSubscription, current, plan, interval);
          const isSelected = selected === plan;
          const planOver = isSelected ? overages : [];
          const coexistence = isSelected && coexistenceWarning(hasCoexistence, plan);
          return (
            <li key={plan} className={styles.planItem}>
              <button
                type="button"
                className={styles.plan}
                aria-pressed={isSelected}
                disabled={locked}
                onClick={() => setSelected(plan)}
              >
                <span className={styles.planHead}>
                  <span className={styles.planName}>{planLabel(plan)}</span>
                  {isCurrent && <span className={`${styles.tag} ${styles.tagCurrent}`}>{t('billing.upgrade.current')}</span>}
                  {!isCurrent && isSelected && <span className={`${styles.tag} ${styles.tagSelected}`}>{t('billing.upgrade.selected')}</span>}
                  {!isCurrent && !isSelected && plan === POPULAR && <span className={styles.tag}>{t('billing.upgrade.popular')}</span>}
                </span>
                <span className={styles.price}>
                  <b>{formatUsd(monthlyEquivalent(plan, interval), language)}</b> {t('billing.upgrade.perMonth')}
                </span>
                {interval !== 'monthly' && (
                  <span className={styles.billed}>
                    {t('billing.upgrade.billedAs', {
                      price: formatUsd(planPrice(plan, interval), language),
                      per: t(`billing.currentPlan.per.${interval}`),
                    })}
                  </span>
                )}
                <span className={styles.features}>
                  {includesList(plan, t, language).map((f) => (
                    <span key={f} className={styles.feature}>
                      <Check size={13} aria-hidden="true" />
                      {f}
                    </span>
                  ))}
                </span>
              </button>
              {(planOver.length > 0 || coexistence) && (
                <div className={styles.over} role="status">
                  <AlertTriangle size={14} aria-hidden="true" />
                  <div>
                    {planOver.map((o) => (
                      <p key={o.kind}>
                        {t(`billing.upgrade.over.${o.kind}`, {
                          used: formatCount(o.used, language),
                          limit: formatCount(o.limit, language),
                          plan: planLabel(plan),
                        })}
                      </p>
                    ))}
                    {coexistence && <p>{t('billing.upgrade.over.coexistence')}</p>}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </InboxDialog>
  );
}
