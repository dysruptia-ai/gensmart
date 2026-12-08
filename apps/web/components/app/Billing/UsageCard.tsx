'use client';

import React from 'react';
import { Bot, FileText, MessageSquare, Users, type LucideIcon } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { resetDay } from '../Today/todayFormat';
import { barTone, formatCount, messagesResetOn, type UsageData, type UsageItem } from './billingFormat';
import styles from './UsageCard.module.css';

interface Props {
  usage: UsageData | null;
  loading: boolean;
}

function Bar({ icon: Icon, label, item, note }: { icon: LucideIcon; label: string; item: UsageItem; note?: string }) {
  const { t, language } = useTranslation();
  const unlimited = item.limit === null;
  const tone = barTone(item.percent);
  return (
    <div className={styles.item}>
      <div className={styles.head}>
        <Icon size={15} aria-hidden="true" className={styles.icon} />
        <span className={styles.label}>{label}</span>
        <span className={styles.value}>
          {unlimited ? (
            t('billing.usage.unlimited')
          ) : (
            <>
              <b>{formatCount(item.used, language)}</b> {t('billing.usage.of', { limit: formatCount(item.limit as number, language) })}
            </>
          )}
        </span>
      </div>
      {!unlimited && (
        <div
          className={styles.track}
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={item.limit as number}
          aria-valuenow={Math.min(item.used, item.limit as number)}
          aria-valuetext={`${formatCount(item.used, language)} ${t('billing.usage.of', { limit: formatCount(item.limit as number, language) })} (${item.percent} %)`}
        >
          <div className={`${styles.fill} ${styles[tone]}`} style={{ width: `${Math.min(item.percent, 100)}%` }} />
        </div>
      )}
      {note && <p className={styles.note}>{note}</p>}
    </div>
  );
}

/** Uso de este mes (web-57): las 4 barras de `/api/billing/usage`. Los mensajes van por mes calendario. */
export default function UsageCard({ usage, loading }: Props) {
  const { t, language } = useTranslation();
  const addon = usage?.messages.addonMessages ?? 0;
  return (
    <section className={styles.card} aria-labelledby="billing-usage-title" aria-busy={loading || undefined}>
      <div>
        <h2 id="billing-usage-title" className={styles.title}>
          {t('billing.usage.title')}
        </h2>
        <p className={styles.lead}>{t('billing.usage.resets', { date: resetDay(messagesResetOn(), language) })}</p>
      </div>
      {loading ? (
        <p className={styles.lead}>{t('billing.usage.loadingUsage')}</p>
      ) : !usage ? (
        <p className={styles.lead} role="alert">
          {t('billing.usage.error')}
        </p>
      ) : (
        <div className={styles.grid}>
          <Bar
            icon={MessageSquare}
            label={t('billing.usage.messages')}
            item={usage.messages}
            note={addon > 0 ? t('billing.usage.addonNote', { count: formatCount(addon, language) }) : undefined}
          />
          <Bar icon={Bot} label={t('billing.usage.agents')} item={usage.agents} />
          <Bar icon={Users} label={t('billing.usage.contacts')} item={usage.contacts} />
          <Bar icon={FileText} label={t('billing.usage.knowledgeFiles')} item={usage.knowledgeFiles} />
        </div>
      )}
    </section>
  );
}
