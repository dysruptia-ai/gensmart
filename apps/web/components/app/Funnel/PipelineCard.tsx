'use client';

import { knownService } from '@gensmart/shared';
import React, { useState } from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import ActionMenu from '../ActionMenu/ActionMenu';
import ContactAvatar from '../Contacts/ContactAvatar';
import ScorePill from '../Contacts/ScorePill';
import StagePill from '../Contacts/StagePill';
import { relativeTime } from '../Inbox/inboxFormat';
import { getChannelMeta } from '../Inbox/channelMeta';
import { FUNNEL_STAGES, type FunnelStage } from '../Contacts/types';
import { cardName, cardSubline, type PipelineContact } from './funnelFormat';
import styles from './FunnelScreen.module.css';

export interface PipelineCardProps {
  contact: PipelineContact;
  stage: FunnelStage;
  dragging: boolean;
  onDragStart: (contactId: string, stage: FunnelStage) => void;
  onDragEnd: () => void;
  onMove: (contact: PipelineContact, from: FunnelStage, to: FunnelStage) => void;
}

/**
 * Tarjeta del Embudo: lo de producción (nombre con enlace a la ficha, correo o teléfono, puntaje, servicio,
 * antigüedad, agente y canal) + el menú "Mover a" (la alternativa al arrastre con teclado y en el teléfono).
 */
export default function PipelineCard({ contact, stage, dragging, onDragStart, onDragEnd, onMove }: PipelineCardProps) {
  const { t, language } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const name = cardName(contact, t('pipeline.card.noName'));
  const sub = cardSubline(contact);
  const channel = contact.source_channel;
  const channelLabel = (() => {
    if (!channel) return null;
    const key = `myAgents.channels.${channel === 'messenger' ? 'facebook' : channel}`;
    const label = t(key);
    return label === key ? getChannelMeta(channel).label : label;
  })();

  return (
    <li
      className={`${styles.card} ${dragging ? styles.cardDragging : ''} ${menuOpen ? styles.cardMenuOpen : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', contact.id);
        onDragStart(contact.id, stage);
      }}
      onDragEnd={onDragEnd}
      title={t('pipeline.card.dragHint')}
    >
      <div className={styles.cardTop}>
        <ContactAvatar name={name} src={contact.avatar_url} />
        <span className={styles.cardWho}>
          <Link href={`/dashboard/contacts/${contact.id}`} className={styles.cardName} draggable={false}>
            {name}
          </Link>
          {sub && <span className={styles.cardSub}>{sub}</span>}
        </span>
        <ScorePill score={contact.ai_score} label={t('pipeline.card.scoreOf', { score: contact.ai_score ?? 0 })} />
        <ActionMenu
          label={t('pipeline.card.move', { name })}
          heading={t('pipeline.card.moveTo')}
          onOpenChange={setMenuOpen}
          items={[
            ...FUNNEL_STAGES.filter((s) => s !== stage).map((s) => ({
              key: s,
              label: t('pipeline.card.moveToStage', { stage: t(`contacts.stages.${s}`) }),
              content: <StagePill stage={s} />,
              onSelect: () => onMove(contact, stage, s),
            })),
            { key: 'open', label: t('pipeline.card.open'), icon: ExternalLink, href: `/dashboard/contacts/${contact.id}`, dividerBefore: true },
          ]}
        />
      </div>
      {knownService(contact.ai_service) && <p className={styles.cardService}>{knownService(contact.ai_service)}</p>}
      <div className={styles.cardMeta}>
        <span className={styles.cardAge}>{relativeTime(contact.created_at, language)}</span>
        {contact.agent_name && (
          <span className={styles.tag} title={contact.agent_name}>
            {contact.agent_name}
          </span>
        )}
        {channelLabel && <span className={styles.tag}>{channelLabel}</span>}
      </div>
    </li>
  );
}
