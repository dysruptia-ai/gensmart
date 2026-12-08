'use client';

import React, { useState } from 'react';
import { ArrowRight, Building2 } from 'lucide-react';
import { api, setAccessToken } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import { formatCount, includesList, isPlanName, planLabel, type ParentPlanView } from './billingFormat';
import styles from './ParentPlanCard.module.css';

interface Props {
  view: ParentPlanView;
  /** El nombre de esta subcuenta. */
  orgName: string;
  /** La persona es owner o admin en la madre: puede pasar a verla (switch-to-parent, web-58). */
  canSwitch: boolean;
  loadingUsage: boolean;
}

/**
 * web-60: en una subcuenta, Plan y facturación no tiene pagos. La subcuenta usa el plan de la madre y
 * sus mensajes, agentes y contactos se suman a los de la familia.
 */
export default function ParentPlanCard({ view, orgName, canSwitch, loadingUsage }: Props) {
  const { t, language } = useTranslation();
  const [switching, setSwitching] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = planLabel(view.plan);

  async function goToParent() {
    setSwitching(true);
    setFailed(false);
    try {
      const r = await api.post<{ accessToken: string }>('/api/organization/switch-to-parent');
      setAccessToken(r.accessToken);
      window.location.replace('/dashboard/billing');
    } catch {
      setFailed(true);
      setSwitching(false);
    }
  }

  return (
    <section className={styles.card} aria-labelledby="billing-parent-plan-title">
      <div className={styles.top}>
        <span className={styles.iconWrap} aria-hidden="true">
          <Building2 size={18} />
        </span>
        <div className={styles.info}>
          <h2 id="billing-parent-plan-title" className={styles.name}>
            {t('billing.parentPlan.title', { parent: view.parentName })}
          </h2>
          <p className={styles.planName}>{t('billing.currentPlan.planName', { plan: label })}</p>
          <p className={styles.lead}>{t('billing.parentPlan.lead', { parent: view.parentName })}</p>
        </div>
      </div>

      {isPlanName(view.plan) && (
        <ul className={styles.includes}>
          {includesList(view.plan, t, language, { subAccounts: false }).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}

      {!loadingUsage && (
        <p className={styles.own}>
          {t('billing.parentPlan.own', {
            count: view.ownMessages,
            name: orgName,
            n: formatCount(view.ownMessages, language),
            total: formatCount(view.familyMessages, language),
          })}
        </p>
      )}

      {canSwitch && (
        <div className={styles.actions}>
          <InboxButton icon={ArrowRight} onClick={() => void goToParent()} loading={switching}>
            {t('billing.parentPlan.seeInParent', { parent: view.parentName })}
          </InboxButton>
          {failed && (
            <p className={styles.error} role="alert">
              {t('settings.parent.backFailed')}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
