'use client';

import React from 'react';
import { ArrowRight, Calendar, CalendarClock, CreditCard, ExternalLink } from 'lucide-react';
import { PARTNER_PLAN_ID } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import { formatOrgDate, formatUsd, includesList, isPlanName, planLabel, planPrice, toInterval, type PlanName, planStatusLine } from './billingFormat';
import type { SubscriptionData } from './types';
import styles from './PlanCard.module.css';

interface Props {
  subscription: SubscriptionData | null;
  loading: boolean;
  timeZone: string | undefined;
  canManage: boolean;
  isManaging: boolean;
  onManage: () => void;
  /** El diálogo devuelve el foco al botón que lo abrió (InboxDialog). */
  onChangePlan: () => void;
  onPayPlan: () => void;
  /** web-87: "Mantener mi plan actual" (cancela el cambio programado). */
  onKeepPlan: () => void;
  keepingPlan: boolean;
  /** web-87: abre la factura de Stripe de una subida pendiente de pago. */
  onCompletePayment: (url: string | null) => void;
  /** web-57b: el botón "Cambiar de plan", para devolverle el foco al cerrar el diálogo. */
  changePlanRef?: React.Ref<HTMLButtonElement>;
}

/**
 * Tu plan (web-57). Los tres estados de antes: en prueba ("Prueba gratis · Termina el…" y "Pagar el
 * plan"), suscrito con primer cobro pendiente y activo (renueva / se cancela / pago vencido / cancelada).
 */
export default function PlanCard({ subscription, loading, timeZone, canManage, isManaging, onManage, onChangePlan, onPayPlan, onKeepPlan, keepingPlan, onCompletePayment, changePlanRef }: Props) {
  const { t, language } = useTranslation();
  const plan: PlanName = isPlanName(subscription?.plan) ? subscription.plan : 'solo';
  // web-65: plan interno del socio aprobado sin plan pagado (nunca se vende ni aparece en el selector)
  const partnerPlan = subscription?.plan === PARTNER_PLAN_ID;
  // web-88: cuenta interna de GenSmart: sin badges de pago, sin cambio de plan ni portal
  const internal = subscription?.internal === true;
  const label = planLabel(plan);
  const hasSubscription = !!subscription?.subscriptionId;
  const inTrial = !!subscription?.trialEndsAt && !hasSubscription;
  const firstChargeAt = hasSubscription ? (subscription?.firstChargeAt ?? null) : null;
  const interval = toInterval(subscription?.interval);
  const includes = partnerPlan ? [] : includesList(plan, t, language);
  const date = (iso: string) => formatOrgDate(iso, timeZone, language);
  // web-73: primer cobro, cancelada en la prueba (sin cobro), se cancela o se renueva
  const statusLine = inTrial || internal ? null : planStatusLine(subscription);
  // web-87: cambio a un plan inferior programado y subida esperando el pago
  const scheduled = hasSubscription && subscription?.scheduledChange && isPlanName(subscription.scheduledChange.plan) ? subscription.scheduledChange : null;
  const pending = hasSubscription && subscription?.pendingChange && isPlanName(subscription.pendingChange.plan) ? subscription.pendingChange : null;

  let badge: { text: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' } | null = null;
  if (subscription && !loading && internal) badge = { text: t('billing.currentPlan.internalAccount'), tone: 'neutral' };
  else if (subscription && !loading && !partnerPlan) {
    if (inTrial) badge = { text: t('billing.currentPlan.freeTrial'), tone: 'warn' };
    // "Suscrito · primer cobro el…" o "Cancelada · termina el…, sin cobro" ya lo dicen (web-73)
    else if (firstChargeAt) badge = null;
    else if (subscription.cancelAtPeriodEnd) badge = { text: t('billing.currentPlan.cancelsAtPeriodEnd'), tone: 'warn' };
    else if (subscription.status === 'active') badge = { text: t('billing.currentPlan.subscriptionActive'), tone: 'ok' };
    else if (subscription.status === 'past_due') badge = { text: t('billing.currentPlan.paymentPastDue'), tone: 'bad' };
    else if (subscription.status === 'canceled' || subscription.status === 'cancelled')
      badge = { text: t('billing.currentPlan.subscriptionCancelled'), tone: 'neutral' };
    else if (subscription.status === 'trialing') badge = { text: t('billing.currentPlan.trial'), tone: 'ok' };
  }

  return (
    <section className={styles.card} aria-labelledby="billing-plan-title" aria-busy={loading || undefined}>
      <div className={styles.top}>
        <div className={styles.info}>
          <div className={styles.nameRow}>
            <h2 id="billing-plan-title" className={styles.name}>
              {partnerPlan ? t('billing.currentPlan.partnerPlan') : t('billing.currentPlan.planName', { plan: label })}
            </h2>
            {badge && <span className={`${styles.badge} ${styles[badge.tone]}`}>{badge.text}</span>}
          </div>
          {loading ? (
            <span className={styles.meta}>{t('billing.currentPlan.loading')}</span>
          ) : internal ? (
            <span className={styles.meta}>{t('billing.currentPlan.internalAccountText')}</span>
          ) : partnerPlan ? (
            <span className={styles.meta}>{t('billing.currentPlan.partnerPlanText')}</span>
          ) : (
            <>
              {interval && (
                <span className={styles.price}>
                  {t('billing.currentPlan.price', {
                    price: formatUsd(planPrice(plan, interval), language),
                    per: t(`billing.currentPlan.per.${interval}`),
                    cycle: t(`billing.currentPlan.cycleName.${interval}`),
                  })}
                </span>
              )}
              {inTrial && subscription?.trialEndsAt && (
                <span className={styles.meta}>
                  <Calendar size={14} aria-hidden="true" />
                  {t('billing.currentPlan.trialEndsOn', { date: date(subscription.trialEndsAt) })}
                </span>
              )}
              {statusLine && (
                <span
                  className={`${styles.meta} ${statusLine.tone === 'ok' ? styles.okText : statusLine.tone === 'warn' ? styles.warnText : ''}`}
                >
                  <Calendar size={14} aria-hidden="true" />
                  {t(statusLine.key, { date: date(statusLine.date) })}
                </span>
              )}
              {scheduled && (
                <span className={`${styles.meta} ${styles.warnText}`}>
                  <CalendarClock size={14} aria-hidden="true" />
                  {t('billing.currentPlan.scheduledChange', {
                    plan: planLabel(scheduled.plan),
                    date: date(scheduled.at),
                    current: label,
                  })}
                </span>
              )}
              {pending && (
                <span className={`${styles.meta} ${styles.warnText}`}>
                  <CreditCard size={14} aria-hidden="true" />
                  {t('billing.currentPlan.pendingChange', { plan: planLabel(pending.plan) })}
                </span>
              )}
            </>
          )}
        </div>
        {canManage && !loading && !internal && (
          <div className={styles.actions}>
            {/* Sin suscripción el portal de Stripe solo guarda una tarjeta: no se ofrece. */}
            {hasSubscription && (
              <InboxButton icon={ExternalLink} onClick={onManage} loading={isManaging}>
                {t('billing.currentPlan.manageSubscription')}
              </InboxButton>
            )}
            {scheduled && (
              <InboxButton onClick={onKeepPlan} loading={keepingPlan}>
                {t('billing.currentPlan.keepPlan')}
              </InboxButton>
            )}
            {pending?.hostedInvoiceUrl && (
              <InboxButton icon={ExternalLink} onClick={() => onCompletePayment(pending.hostedInvoiceUrl)}>
                {t('billing.currentPlan.completePayment')}
              </InboxButton>
            )}
            {inTrial && (
              <InboxButton variant="primary" onClick={onPayPlan}>
                {t('billing.currentPlan.payPlan', { plan: label })}
              </InboxButton>
            )}
            <InboxButton
              ref={changePlanRef}
              variant={inTrial && !partnerPlan ? 'ghost' : 'primary'}
              icon={ArrowRight}
              onClick={onChangePlan}
              aria-haspopup="dialog"
            >
              {partnerPlan ? t('billing.currentPlan.choosePlan') : t('billing.currentPlan.changePlan')}
            </InboxButton>
          </div>
        )}
      </div>

      {includes.length > 0 && (
        <ul className={styles.includes} aria-label={t('billing.currentPlan.includedLabel')}>
          {includes.map((text) => (
            <li key={text} className={styles.chip}>
              {text}
            </li>
          ))}
        </ul>
      )}

      {internal ? null : !canManage ? (
        <p className={styles.hint}>{t('billing.currentPlan.memberHint')}</p>
      ) : (
        hasSubscription && <p className={styles.hint}>{t('billing.currentPlan.manageHint')}</p>
      )}
    </section>
  );
}
