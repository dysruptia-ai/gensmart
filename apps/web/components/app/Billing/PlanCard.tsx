'use client';

import React from 'react';
import { ArrowRight, Calendar, ExternalLink } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import { formatCount, formatOrgDate, formatUsd, isPlanName, planIncludes, planLabel, planPrice, toInterval, type PlanName } from './billingFormat';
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

type T = (key: string, values?: Record<string, string | number>) => string;

/** Lo incluido en el plan, desde PLAN_LIMITS (todos los planes tienen los 6 canales). */
export function includesList(plan: PlanName, t: T, language: string): string[] {
  const inc = planIncludes(plan);
  const n = (v: number) => formatCount(v, language);
  // `count` elige el plural; `n` es el número con separador de miles del idioma
  const counted = (key: string, v: number) => t(key, { count: v, n: n(v) });
  return [
    inc.agents === null ? t('billing.includes.agentsUnlimited') : counted('billing.includes.agents', inc.agents),
    t('billing.includes.messages', { n: n(inc.messages) }),
    inc.contacts === null ? t('billing.includes.contactsUnlimited') : counted('billing.includes.contacts', inc.contacts),
    inc.knowledgeFiles === null ? t('billing.includes.filesUnlimited') : counted('billing.includes.files', inc.knowledgeFiles),
    inc.subAccounts === null
      ? t('billing.includes.subAccountsUnlimited')
      : inc.subAccounts === 0
        ? t('billing.includes.subAccountsNone')
        : counted('billing.includes.subAccounts', inc.subAccounts),
    t('billing.includes.channels', { n: inc.channels }),
  ];
}

/**
 * Tu plan (web-57). Los tres estados de antes: en prueba ("Prueba gratis · Termina el…" y "Pagar el
 * plan"), suscrito con primer cobro pendiente y activo (renueva / se cancela / pago vencido / cancelada).
 */
export default function PlanCard({ subscription, loading, timeZone, canManage, isManaging, onManage, onChangePlan, onPayPlan, changePlanRef }: Props) {
  const { t, language } = useTranslation();
  const plan: PlanName = isPlanName(subscription?.plan) ? subscription.plan : 'solo';
  const label = planLabel(plan);
  const hasSubscription = !!subscription?.subscriptionId;
  const inTrial = !!subscription?.trialEndsAt && !hasSubscription;
  const firstChargeAt = hasSubscription ? (subscription?.firstChargeAt ?? null) : null;
  const interval = toInterval(subscription?.interval);
  const includes = includesList(plan, t, language);
  const date = (iso: string) => formatOrgDate(iso, timeZone, language);

  let badge: { text: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' } | null = null;
  if (subscription && !loading) {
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
              {t('billing.currentPlan.planName', { plan: label })}
            </h2>
            {badge && <span className={`${styles.badge} ${styles[badge.tone]}`}>{badge.text}</span>}
          </div>
          {loading ? (
            <span className={styles.meta}>{t('billing.currentPlan.loading')}</span>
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
              variant={inTrial ? 'ghost' : 'primary'}
              icon={ArrowRight}
              onClick={onChangePlan}
              aria-haspopup="dialog"
            >
              {t('billing.currentPlan.changePlan')}
            </InboxButton>
          </div>
        )}
      </div>

      <ul className={styles.includes} aria-label={t('billing.currentPlan.includedLabel')}>
        {includes.map((text) => (
          <li key={text} className={styles.chip}>
            {text}
          </li>
        ))}
      </ul>

      {!canManage ? (
        <p className={styles.hint}>{t('billing.currentPlan.memberHint')}</p>
      ) : (
        hasSubscription && <p className={styles.hint}>{t('billing.currentPlan.manageHint')}</p>
      )}
    </section>
  );
}
