'use client';

import React from 'react';
import Link from 'next/link';
import { MessagesSquare } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { relativeTime } from '../Inbox/inboxFormat';
import { getChannelMeta } from '../Inbox/channelMeta';
import card from './DetailCard.module.css';
import styles from './ContactConversationsCard.module.css';
import type { ContactConversation } from './types';

/** Las conversaciones del contacto, con enlace al hilo en la Bandeja (como producción). */
export default function ContactConversationsCard({ conversations }: { conversations: ContactConversation[] }) {
  const { t, language } = useTranslation();
  return (
    <section className={card.card} aria-labelledby="contact-convs-title">
      <div className={card.head}>
        <span className={card.headIcon} aria-hidden="true">
          <MessagesSquare size={16} />
        </span>
        <h2 id="contact-convs-title" className={card.title}>
          {t('contactDetail.conversations.title')}
        </h2>
        <span className={card.count}>{conversations.length}</span>
      </div>
      {conversations.length === 0 ? (
        <p className={card.muted}>{t('contactDetail.conversations.empty')}</p>
      ) : (
        <ul className={styles.list}>
          {conversations.map((c) => {
            const meta = getChannelMeta(c.channel);
            const Icon = meta.icon;
            const status =
              c.status === 'closed'
                ? c.closed_outcome
                  ? t('contactDetail.conversations.closedWith', { outcome: t(`inbox.outcomes.${c.closed_outcome}`) })
                  : t('contactDetail.conversations.status.closed')
                : t(`contactDetail.conversations.status.${c.status === 'human_takeover' ? 'human_takeover' : 'active'}`);
            return (
              <li key={c.id}>
                <Link href={`/dashboard/conversations/${c.id}`} className={styles.item}>
                  <span className={styles.icon} style={{ color: meta.color }} aria-hidden="true">
                    <Icon size={15} />
                  </span>
                  <span className={styles.body}>
                    <span className={styles.who}>
                      {c.agent_name ?? t('contactDetail.conversations.unknownAgent')} · {meta.label}
                    </span>
                    <span className={styles.meta}>
                      {t('contactDetail.conversations.messages', { count: c.message_count })} ·{' '}
                      {relativeTime(c.last_message_at ?? c.created_at, language)}
                    </span>
                  </span>
                  <span className={`${styles.status} ${c.status === 'closed' ? styles.closed : c.status === 'human_takeover' ? styles.human : ''}`}>
                    {status}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
