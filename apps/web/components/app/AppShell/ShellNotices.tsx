'use client';

import React, { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AlertTriangle, ArrowLeft, Building2, X } from 'lucide-react';
import { api, setAccessToken } from '@/lib/api';
import { USAGE_WARNING_PERCENT } from '@gensmart/shared';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import { OPEN_PAY_PLAN_EVENT } from '@/lib/billingEvents';
import {
  formatCount,
  isDismissedToday,
  localDay,
  messagesResetOn,
  noticeKey,
  usageNotice,
  type UsageNoticeId,
} from '../Billing/billingFormat';
import { resetDay } from '../Today/todayFormat';
import TrialNotice from './TrialNotice';
import type { OrgSummary, UsageSummary } from './useShellData';
import styles from './ShellNotices.module.css';

interface Props {
  org: OrgSummary | null;
  usage: UsageSummary | null;
}

const BILLING = '/dashboard/billing';

function readDismissed(orgId: string | undefined): Partial<Record<UsageNoticeId, string>> {
  if (!orgId || typeof window === 'undefined') return {};
  try {
    return {
      usage80: window.localStorage.getItem(noticeKey(orgId, 'usage80')) ?? undefined,
      usage100: window.localStorage.getItem(noticeKey(orgId, 'usage100')) ?? undefined,
    };
  } catch {
    return {};
  }
}

/**
 * Avisos del shell (web-57), entre el encabezado y el contenido: prueba gratis, cuenta suspendida y
 * mensajes al 80 % y al 100 %. Los de uso se cierran hasta el día siguiente (localStorage, por
 * organización); el de cuenta suspendida no se cierra.
 */
export default function ShellNotices({ org, usage }: Props) {
  const { t, language } = useTranslation();
  const { user, isSuspended } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const orgId = user?.orgId;
  const canPay = user?.role === 'owner' || user?.role === 'admin';

  // `alert` solo si se suspende durante la sesión; si ya estaba al cargar, `status`.
  const [suspendedAtLoad] = useState(isSuspended);
  const [dismissed, setDismissed] = useState(() => ({ orgId, values: readDismissed(orgId) }));
  const dismissedValues = dismissed.orgId === orgId ? dismissed.values : readDismissed(orgId);

  const notice = usageNotice(usage?.messages ?? null, USAGE_WARNING_PERCENT);
  const showUsage = notice !== null && !isDismissedToday(dismissedValues[notice] ?? null);
  const reset = resetDay(messagesResetOn(), language);

  function dismiss(id: UsageNoticeId) {
    const day = localDay();
    // Sin localStorage, se cierra hasta recargar (como antes).
    try {
      if (orgId) window.localStorage.setItem(noticeKey(orgId, id), day);
    } catch {
      /* sin almacenamiento */
    }
    setDismissed({ orgId, values: { ...dismissedValues, [id]: day } });
  }

  function openPay() {
    if (pathname === BILLING) window.dispatchEvent(new Event(OPEN_PAY_PLAN_EVENT));
    else router.push(`${BILLING}?pay=1`);
  }

  const messages = usage?.messages;
  // web-60: una subcuenta usa el plan de su madre: los números son de la familia y nada se compra aquí
  const parent = org?.parent ?? null;
  const canGoToParent = parent?.canSwitch === true;

  // web-58: en una subcuenta, volver a la principal (sesión nueva con su cookie de refresh)
  const [goingBack, setGoingBack] = useState(false);
  const [backError, setBackError] = useState(false);
  async function backToParent(to = '/dashboard') {
    setGoingBack(true);
    setBackError(false);
    try {
      const r = await api.post<{ accessToken: string }>('/api/organization/switch-to-parent');
      setAccessToken(r.accessToken);
      window.location.replace(to);
    } catch {
      setBackError(true);
      setGoingBack(false);
    }
  }

  return (
    <div className={styles.notices}>
      {org?.parent && (
        <div className={`${styles.notice} ${styles.info}`} role="status">
          <Building2 size={16} aria-hidden="true" className={styles.icon} />
          <p className={styles.text}>
            {t('settings.parent.band', { name: org.name ?? '' })}
            {backError && <> {t('settings.parent.backFailed')}</>}
          </p>
          <div className={styles.actions}>
            <button type="button" className={`${styles.btn} ${styles.btnStrong}`} onClick={() => void backToParent()} disabled={goingBack} aria-busy={goingBack || undefined}>
              <ArrowLeft size={14} aria-hidden="true" />
              {t('settings.parent.back', { parent: org.parent.name })}
            </button>
          </div>
        </div>
      )}
      {org?.trialEndsAt && <TrialNotice trialEndsAt={org.trialEndsAt} canPay={canPay} />}

      {isSuspended && parent && (
        <div className={`${styles.notice} ${styles.bad}`} role={suspendedAtLoad ? 'status' : 'alert'}>
          <AlertTriangle size={16} aria-hidden="true" className={styles.icon} />
          <p className={styles.text}>
            {t('shell.notices.suspendedParent', { parent: parent.name })}
            {!canGoToParent && <> {t('shell.notices.askParent', { parent: parent.name })}</>}
          </p>
          {canGoToParent && (
            <div className={styles.actions}>
              <button type="button" className={`${styles.btn} ${styles.btnStrong}`} onClick={() => void backToParent(BILLING)} disabled={goingBack}>
                {t('shell.notices.goToParent', { parent: parent.name })}
              </button>
            </div>
          )}
        </div>
      )}

      {isSuspended && !parent && (
        <div className={`${styles.notice} ${styles.bad}`} role={suspendedAtLoad ? 'status' : 'alert'}>
          <AlertTriangle size={16} aria-hidden="true" className={styles.icon} />
          <p className={styles.text}>
            {t('shell.notices.suspended')}
            {!canPay && <> {t('shell.notices.suspendedMember')}</>}
          </p>
          {canPay && (
            <div className={styles.actions}>
              <button type="button" className={`${styles.btn} ${styles.btnStrong}`} onClick={openPay}>
                {t('shell.notices.reactivate')}
              </button>
            </div>
          )}
        </div>
      )}

      {showUsage && messages && messages.limit !== null && (
        <div className={`${styles.notice} ${notice === 'usage100' ? styles.bad : styles.warn}`} role="status">
          <AlertTriangle size={16} aria-hidden="true" className={styles.icon} />
          <p className={styles.text}>
            {parent
              ? notice === 'usage100'
                ? t('shell.notices.usage100Parent', { limit: formatCount(messages.limit, language), parent: parent.name, date: reset })
                : t('shell.notices.usage80Parent', {
                    p: messages.percent,
                    used: formatCount(messages.used, language),
                    limit: formatCount(messages.limit, language),
                    parent: parent.name,
                    date: reset,
                  })
              : notice === 'usage100'
                ? t('shell.notices.usage100', { limit: formatCount(messages.limit, language), date: reset })
                : t('shell.notices.usage80', {
                    p: messages.percent,
                    used: formatCount(messages.used, language),
                    limit: formatCount(messages.limit, language),
                    date: reset,
                  })}
            {parent && !canGoToParent && <> {t('shell.notices.askParentMessages', { parent: parent.name })}</>}
          </p>
          <div className={styles.actions}>
            {parent && canGoToParent && (
              <button type="button" className={`${styles.btn} ${styles.btnStrong}`} onClick={() => void backToParent(BILLING)} disabled={goingBack}>
                {t('shell.notices.goToParent', { parent: parent.name })}
              </button>
            )}
            {!parent && canPay && (
              <button type="button" className={`${styles.btn} ${styles.btnStrong}`} onClick={() => router.push(BILLING)}>
                {t('shell.notices.buyMessages')}
              </button>
            )}
            {!parent && canPay && notice === 'usage80' && (
              <button type="button" className={styles.btn} onClick={() => router.push(BILLING)}>
                {t('shell.notices.changePlan')}
              </button>
            )}
            <button
              type="button"
              className={styles.close}
              onClick={() => dismiss(notice)}
              aria-label={t('shell.notices.close')}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
