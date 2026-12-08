'use client';

import React from 'react';
import Link from 'next/link';
import { Copy, Pencil, Play, Trash2 } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import ActionMenu, { type ActionMenuItem } from '../ActionMenu/ActionMenu';
import { getChannelMeta } from '../Inbox/channelMeta';
import { relativeTime } from '../Inbox/inboxFormat';
import { activeChannels, agentState, initialsOf, type AgentDayStats, type AgentListItem } from './agentsFormat';
import styles from './AgentsScreen.module.css';

export interface AgentTileProps {
  agent: AgentListItem;
  /** `undefined` mientras cargan (o si fallaron) los números del día. */
  stats: AgentDayStats | undefined;
  canManage: boolean;
  canDuplicate: boolean;
  timeZone: string | undefined;
  now: number;
  onDuplicate: (agent: AgentListItem) => void;
  onDelete: (agent: AgentListItem) => void;
}

/** Tarjeta de un agente (web-49). Toda la tarjeta lleva al editor (enlace del nombre estirado); el menú no. */
export default function AgentTile({ agent, stats, canManage, canDuplicate, timeZone, now, onDuplicate, onDelete }: AgentTileProps) {
  const { t, language } = useTranslation();
  const state = agentState(agent);
  const channels = activeChannels(agent.channels);
  const editHref = `/dashboard/agents/${agent.id}`;
  const updated = new Date(agent.updatedAt);
  const fullDate = new Intl.DateTimeFormat(language === 'es' ? 'es' : 'en', {
    dateStyle: 'long',
    timeStyle: 'short',
    ...(timeZone ? { timeZone } : {}),
  }).format(updated);

  const items: ActionMenuItem[] = [
    { key: 'edit', label: t('myAgents.menu.edit'), icon: Pencil, href: editHref },
    { key: 'test', label: t('myAgents.menu.test'), icon: Play, href: `${editHref}?test=1` },
  ];
  if (canManage && canDuplicate) {
    items.push({ key: 'duplicate', label: t('myAgents.menu.duplicate'), icon: Copy, onSelect: () => onDuplicate(agent) });
  }
  if (canManage) {
    items.push({ key: 'delete', label: t('myAgents.menu.delete'), icon: Trash2, danger: true, dividerBefore: true, onSelect: () => onDelete(agent) });
  }

  return (
    <article className={styles.card}>
      <div className={styles.cardHead}>
        {agent.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- avatar subido (/uploads), tamaño fijo
          <img className={styles.avatar} src={agent.avatarUrl} alt="" width={42} height={42} />
        ) : (
          <span className={styles.avatar} aria-hidden="true">
            {agent.avatarInitials || initialsOf(agent.name)}
          </span>
        )}
        <div className={styles.cardTitle}>
          <Link href={editHref} className={styles.cardLink}>
            {agent.name}
          </Link>
          {agent.partnerDemoOf && <span className={styles.demoTag}>{t('agents.demoTag')}</span>}
          {agent.description && <p className={styles.cardDesc}>{agent.description}</p>}
        </div>
        <div className={styles.cardMenu}>
          <ActionMenu label={t('myAgents.menu.label', { name: agent.name })} items={items} />
        </div>
      </div>

      <ul className={styles.channels} aria-label={t('myAgents.card.channels')}>
        {channels.length === 0 ? (
          <li className={styles.noChannels}>{t('myAgents.card.noChannels')}</li>
        ) : (
          channels.map((c) => {
            const meta = getChannelMeta(c);
            const Icon = meta.icon;
            return (
              <li key={c} className={styles.channel}>
                <Icon size={12} aria-hidden="true" style={{ color: meta.color }} />
                {c === 'email' ? t('myAgents.channels.email') : meta.label}
              </li>
            );
          })
        )}
      </ul>

      {state === 'draft' ? (
        <p className={styles.numbersDraft}>{t('myAgents.card.publishHint')}</p>
      ) : (
        <div className={styles.numbers}>
          <span>
            <b>{stats ? stats.today : '—'}</b>
            <span>{t('myAgents.card.conversationsToday', { count: stats?.today ?? 0 })}</span>
          </span>
          <span>
            <b>{stats ? stats.askedHelp : '—'}</b>
            <span>{t('myAgents.card.askedHelp', { count: stats?.askedHelp ?? 0 })}</span>
          </span>
        </div>
      )}

      <div className={styles.cardFoot}>
        <span className={`${styles.state} ${styles[`state_${state}`]}`}>{t(`myAgents.state.${state}`)}</span>
        <span className={styles.updated} title={fullDate}>
          {t('myAgents.card.updated', { when: relativeTime(agent.updatedAt, language, now) })}
        </span>
      </div>
    </article>
  );
}
