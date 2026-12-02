'use client';

import React from 'react';
import { ArrowRightLeft, CalendarCheck, CircleCheck, Clock, LifeBuoy, MessageSquare, Star, type LucideIcon } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { relativeTime } from '../Inbox/inboxFormat';
import { getChannelMeta } from '../Inbox/channelMeta';
import { reasonLabel } from '../Reports/reportsCsv';
import type { HandoffReason } from '@gensmart/shared';
import card from './DetailCard.module.css';
import styles from './ContactActivity.module.css';
import type { TimelineEvent } from './types';

const ICONS: Record<string, LucideIcon> = {
  conversation_started: MessageSquare,
  conversation_closed: CircleCheck,
  handoff_requested: LifeBuoy,
  appointment_booked: CalendarCheck,
  stage_changed: ArrowRightLeft,
  scored: Star,
};

/**
 * La actividad del contacto (`GET /timeline`): inicio y cierre de conversaciones, como producción, y desde
 * web-55 también los pedidos de ayuda, las citas, el último cambio de etapa y el último puntaje.
 */
export default function ContactActivity({ events, timeZone }: { events: TimelineEvent[]; timeZone: string | undefined }) {
  const { t, language } = useTranslation();

  const describe = (ev: TimelineEvent): string => {
    const m = ev.metadata ?? {};
    const str = (k: string) => (typeof m[k] === 'string' ? (m[k] as string) : null);
    switch (ev.type) {
      case 'conversation_started':
        return t('contactDetail.activity.started', { channel: getChannelMeta(str('channel') ?? '').label });
      case 'conversation_closed': {
        const outcome = str('outcome');
        return outcome
          ? t('contactDetail.activity.closedWith', { outcome: t(`inbox.outcomes.${outcome}`) })
          : t('contactDetail.activity.closed');
      }
      case 'handoff_requested': {
        const reason = str('reason');
        return reason
          ? t('contactDetail.activity.handoffWith', { reason: reasonLabel(t, reason as HandoffReason).toLowerCase() })
          : t('contactDetail.activity.handoff');
      }
      case 'appointment_booked': {
        const start = str('startTime');
        const when = start
          ? new Intl.DateTimeFormat(language === 'es' ? 'es-CO' : 'en-US', {
              day: 'numeric',
              month: 'short',
              hour: 'numeric',
              minute: '2-digit',
              ...(timeZone ? { timeZone } : {}),
            }).format(new Date(start))
          : '';
        const title = str('title') || t('contactDetail.activity.appointmentNoTitle');
        const key = str('status') === 'cancelled' ? 'contactDetail.activity.appointmentCancelled' : 'contactDetail.activity.appointment';
        return t(key, { title, when });
      }
      case 'stage_changed':
        return t('contactDetail.activity.stage', { stage: t(`contacts.stages.${str('stage') ?? 'lead'}`) });
      case 'scored': {
        const score = typeof m['score'] === 'number' ? (m['score'] as number) : 0;
        const level = score >= 7 ? 'high' : score >= 4 ? 'mid' : 'low';
        return t('contactDetail.activity.scored', { score, level: t(`contactDetail.activity.level.${level}`) });
      }
      default:
        return ev.description;
    }
  };

  return (
    <section className={card.card} aria-labelledby="contact-activity-title">
      <div className={card.head}>
        <span className={card.headIcon} aria-hidden="true">
          <Clock size={16} />
        </span>
        <h2 id="contact-activity-title" className={card.title}>
          {t('contactDetail.activity.title')}
        </h2>
      </div>
      {events.length === 0 ? (
        <p className={card.muted}>{t('contactDetail.activity.empty')}</p>
      ) : (
        <ol className={styles.list}>
          {events.map((ev, i) => {
            const Icon = ICONS[ev.type] ?? Clock;
            return (
              <li key={`${ev.type}-${ev.date}-${i}`} className={styles.event}>
                <span className={`${styles.icon} ${ev.type === 'handoff_requested' ? styles.warn : ''}`} aria-hidden="true">
                  <Icon size={14} />
                </span>
                <span className={styles.body}>
                  <span className={styles.text}>{describe(ev)}</span>
                  <time className={styles.date} dateTime={ev.date}>
                    {relativeTime(ev.date, language)}
                  </time>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
