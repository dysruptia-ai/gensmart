'use client';

import React, { useState } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxDialog from '../Inbox/InboxDialog';
import InboxButton from '../Inbox/InboxButton';
import { includesList } from './billingFormat';
import {
  INTERVALS,
  PLAN_ORDER,
  downgradeOverages,
  formatCount,
  formatOrgDate,
  formatUsd,
  intervalDiscount,
  monthlyEquivalent,
  planLabel,
  planPrice,
  summaryCase,
  type Interval,
  type PlanName,
  type UsageData,
} from './billingFormat';
import styles from './ChangePlanDialog.module.css';

interface Props {
  currentPlan: PlanName;
  /** Plan elegido al abrir (por ejemplo, "Pagar el plan" durante la prueba). */
  initialPlan: PlanName | null;
  /** Con suscripción de Stripe; sin ella, el plan actual también se puede pagar. */
  hasSubscription: boolean;
  /** Fin de la prueba de GenSmart (null sin prueba o con suscripción). */
  trialEndsAt: string | null;
  usage: UsageData | null;
  timeZone: string | undefined;
  loading: boolean;
  /** Si quien abrió el diálogo ya no está, el foco vuelve aquí ("Cambiar de plan"). */
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onSelect: (plan: PlanName, interval: Interval) => void;
}

/** El plan más elegido, como antes. */
const POPULAR: PlanName = 'pro';

/** Cambiar de plan (web-57, `Cambiar.dc.html`): 4 planes, 3 ciclos, aviso al bajar y resumen antes de confirmar. */
export default function ChangePlanDialog({
  currentPlan,
  initialPlan,
  hasSubscription,
  trialEndsAt,
  usage,
  timeZone,
  loading,
  returnFocusRef,
  onClose,
  onSelect,
}: Props) {
  const { t, language } = useTranslation();
  const [interval, setInterval] = useState<Interval>('monthly');
  const [selected, setSelected] = useState<PlanName | null>(initialPlan);
  const [openedAt] = useState(() => Date.now());

  const summary = summaryCase(hasSubscription, trialEndsAt, openedAt);
  const overages = selected ? downgradeOverages(usage, selected) : [];
  const cycleName = (i: Interval) => t(`billing.currentPlan.cycleName.${i}`);

  let summaryText: string | null = null;
  if (selected) {
    if (summary.kind === 'prorated') {
      summaryText = t('billing.upgrade.prorated', {
        from: planLabel(currentPlan),
        to: planLabel(selected),
        cycle: cycleName(interval),
        price: t('billing.upgrade.billedAs', {
          price: formatUsd(planPrice(selected, interval), language),
          per: t(`billing.currentPlan.per.${interval}`),
        }),
      });
    } else if (summary.kind === 'deferred') {
      summaryText = t('billing.upgrade.deferredCharge', { date: formatOrgDate(summary.chargeAt, timeZone, language) });
    } else {
      summaryText = t('billing.upgrade.chargedToday');
    }
  }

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
              disabled={!selected}
              onClick={() => selected && onSelect(selected, interval)}
            >
              {selected
                ? t(hasSubscription ? 'billing.upgrade.upgradeTo' : 'billing.upgrade.payPlan', { plan: planLabel(selected) })
                : t('billing.upgrade.selectPlan')}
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
              onClick={() => setInterval(i)}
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
          // Con suscripción, el plan actual no se vuelve a elegir; sin ella, sí (pagar el plan actual).
          const locked = isCurrent && hasSubscription;
          const isSelected = selected === plan;
          const planOver = isSelected ? overages : [];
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
              {planOver.length > 0 && (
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
