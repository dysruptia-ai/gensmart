'use client';

import React from 'react';
import { ArrowRight, Calendar, ExternalLink } from 'lucide-react';
import { PARTNER_PLAN_ID } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import { formatOrgDate, formatUsd, includesList, isPlanName, planLabel, planPrice, toInterval, type PlanName } from './billingFormat';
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
  /** web-57b: el botón "Cambiar de plan", para devolverle el foco al cerrar el diálogo. */
  changePlanRef?: React.Ref<HTMLButtonElement>;
}

/**
 * Tu plan (web-57). Los tres estados de antes: en prueba ("Prueba gratis · Termina el…" y "Pagar el
 * plan"), suscrito con primer cobro pendiente y activo (renueva / se cancela / pago vencido / cancelada).
 */
export default function PlanCard({ subscription, loading, timeZone, canManage, isManaging, onManage, onChangePlan, onPayPlan, changePlanRef }: Props) {
  const { t, language } = useTranslation();
  const plan: PlanName = isPlanName(subscription?.plan) ? subscription.plan : 'solo';
  // web-65: plan interno del socio aprobado sin plan pagado (nunca se vende ni aparece en el selector)
  const partnerPlan = subscription?.plan === PARTNER_PLAN_ID;
  const label = planLabel(plan);
  const hasSubscription = !!subscription?.subscriptionId;
  const inTrial = !!subscription?.trialEndsAt && !hasSubscription;
  const firstChargeAt = hasSubscription ? (subscription?.firstChargeAt ?? null) : null;
  const interval = toInterval(subscription?.interval);
  const includes = partnerPlan ? [] : includesList(plan, t, language);
  const date = (iso: string) => formatOrgDate(iso, timeZone, language);

  let badge: { text: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' } | null = null;
  if (subscription && !loading && !partnerPlan) {
    if (inTrial) badge = { text: t('billing.currentPlan.freeTrial'), tone: 'warn' };
    else if (firstChargeAt) badge = null; // "Suscrito · primer cobro el…" ya lo dice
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
              {firstChargeAt && (
                <span className={`${styles.meta} ${styles.okText}`}>
                  <Calendar size={14} aria-hidden="true" />
                  {t('billing.currentPlan.subscribedFirstCharge', { date: date(firstChargeAt) })}
                </span>
              )}
              {!inTrial && !firstChargeAt && subscription?.currentPeriodEnd && (
                <span className={`${styles.meta} ${subscription.cancelAtPeriodEnd ? styles.warnText : ''}`}>
                  <Calendar size={14} aria-hidden="true" />
                  {t(subscription.cancelAtPeriodEnd ? 'billing.currentPlan.cancels' : 'billing.currentPlan.renews', {
                    date: date(subscription.currentPeriodEnd),
                  })}
                </span>
              )}
            </>
          )}
        </div>
        {canManage && !loading && (
          <div className={styles.actions}>
            {/* Sin suscripción el portal de Stripe solo guarda una tarjeta: no se ofrece. */}
            {hasSubscription && (
              <InboxButton icon={ExternalLink} onClick={onManage} loading={isManaging}>
                {t('billing.currentPlan.manageSubscription')}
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

      {!canManage ? (
        <p className={styles.hint}>{t('billing.currentPlan.memberHint')}</p>
      ) : (
        hasSubscription && <p className={styles.hint}>{t('billing.currentPlan.manageHint')}</p>
      )}
    </section>
  );
}
