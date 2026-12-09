'use client';

import React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { OPEN_PAY_PLAN_EVENT } from '@/lib/billingEvents';
import { useTranslation } from '@/hooks/useTranslation';
import styles from './TrialNotice.module.css';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Días de calendario que faltan para el fin de la prueba (0 = termina hoy).
 * `null` si la prueba ya terminó: entonces no se muestra la franja.
 */
export function trialDaysLeft(trialEndsAt: string, now: Date = new Date()): number | null {
  const end = new Date(trialEndsAt);
  if (Number.isNaN(end.getTime()) || end.getTime() <= now.getTime()) return null;
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((startOf(end) - startOf(now)) / DAY);
}

/**
 * web-72: la clave del texto. `partner` = dueño socio APROBADO con prueba de Pro: al vencer pasa al plan de
 * socio sin cobro y su agente de demo sigue (partner-plan.service.ts), así que el texto lo dice.
 */
export function trialMessageKey(days: number, partner: boolean): string {
  const base = partner ? 'shell.trial.partner' : 'shell.trial';
  return days === 0 ? `${base}.today` : days === 1 ? `${base}.one` : `${base}.many`;
}

/** web-72: ¿la barra de socio? Dueño, socio aprobado, prueba de Pro y no subcuenta. */
export function isPartnerTrial(role: string | undefined, partnerStatus: string | undefined, plan: string | null | undefined, isSubAccount: boolean): boolean {
  return role === 'owner' && partnerStatus === 'approved' && plan === 'pro' && !isSubAccount;
}

/**
 * Franja de la prueba gratis, arriba del contenido. web-57: sin `canPay` (un miembro, que no puede
 * pagar) va el texto sin el botón.
 */
export default function TrialNotice({
  trialEndsAt,
  canPay = true,
  partner = false,
}: {
  trialEndsAt: string;
  canPay?: boolean;
  /** web-72: el texto del socio aprobado (ver `isPartnerTrial`). */
  partner?: boolean;
}) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const router = useRouter();
  const days = trialDaysLeft(trialEndsAt);
  if (days === null) return null;
  const message = t(trialMessageKey(days, partner), { n: days });
  return (
    <div className={styles.notice} role="status">
      <span>{message}</span>
      {/* Nunca el portal de Stripe: sin suscripción solo guarda una tarjeta. */}
      {canPay && (
        <button
          type="button"
          className={styles.link}
          onClick={() => {
            if (pathname === '/dashboard/billing') window.dispatchEvent(new Event(OPEN_PAY_PLAN_EVENT));
            else router.push('/dashboard/billing?pay=1');
          }}
        >
          {t('shell.trial.cta')}
        </button>
      )}
    </div>
  );
}
