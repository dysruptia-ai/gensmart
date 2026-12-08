'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowRight, CalendarClock, Flame, LifeBuoy, RotateCcw, type LucideIcon } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { formatOrgTime } from '@/lib/org-time';
import InboxButton from '../Inbox/InboxButton';
import type { InboxCounts, TodayStats } from './types';
import styles from './ForToday.module.css';

export interface ForTodayProps {
  stats: TodayStats | null;
  counts: InboxCounts | null;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
}

/**
 * "Para hoy" (web-55): quién necesita a alguien en la Bandeja (el mismo contador del riel), las citas de hoy
 * con la próxima (en la zona de la organización) y los leads calientes puntuados hoy.
 */
export default function ForToday({ stats, counts, loading, error, onRetry }: ForTodayProps) {
  const { t, language } = useTranslation();
  const label = t('today.forToday.label');

  if (error) {
    return (
      <section aria-label={label} className={styles.error} role="alert">
        <p>{t('today.error')}</p>
        <InboxButton icon={RotateCcw} onClick={onRetry}>
          {t('today.retry')}
        </InboxButton>
      </section>
    );
  }
  if (loading || !stats || !counts) {
    return (
      <section aria-label={label} aria-busy="true" className={styles.row}>
        {[0, 1, 2].map((i) => (
          <div key={i} className={styles.skeleton} />
        ))}
      </section>
    );
  }

  const { appointments, hotLeads, timeZone } = stats.forToday;
  const time = appointments.nextAt
    ? formatOrgTime(new Date(appointments.nextAt), timeZone, language, {
        zoneLabel: (zone) => (zone === 'UTC' ? t('inbox.when.zoneUtc') : t('inbox.when.zone', { zone })),
      })
    : null;

  return (
    <section aria-label={label} className={styles.row}>
      <Tile
        href="/dashboard/conversations?view=needs"
        icon={LifeBuoy}
        tone="warn"
        value={counts.needs}
        text={t('today.forToday.needs', { count: counts.needs })}
        link={t('today.forToday.needsLink')}
      />
      <Tile
        href="/dashboard/calendar"
        icon={CalendarClock}
        tone="info"
        value={appointments.count}
        text={
          time
            ? t('today.forToday.appointmentsNext', { count: appointments.count, time })
            : t('today.forToday.appointments', { count: appointments.count })
        }
        link={t('today.forToday.calendarLink')}
      />
      <Tile
        href={`/dashboard/contacts?score=${hotLeads.minScore}-10`}
        icon={Flame}
        tone="ok"
        value={hotLeads.count}
        text={t('today.forToday.hot', { count: hotLeads.count, score: hotLeads.minScore })}
        link={t('today.forToday.hotLink')}
      />
    </section>
  );
}

function Tile(props: { href: string; icon: LucideIcon; tone: 'warn' | 'info' | 'ok'; value: number; text: string; link: string }) {
  const Icon = props.icon;
  return (
    <Link href={props.href} className={styles.tile}>
      <span className={`${styles.icon} ${styles[props.tone]}`} aria-hidden="true">
        <Icon size={18} />
      </span>
      <span className={styles.text}>
        <b className={styles.value}>{props.value}</b>
        <span className={styles.desc}>{props.text}</span>
      </span>
      <span className={styles.link}>
        {props.link}
        <ArrowRight size={14} aria-hidden="true" />
      </span>
    </Link>
  );
}
