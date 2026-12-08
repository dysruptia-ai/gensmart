'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { initialsOf } from '../Agents/agentsFormat';
import type { Tone } from './wizardPrompt';
import s from './AgentWizard.module.css';

export interface WizardPreviewProps {
  name: string;
  templateName: string | null;
  tone: Tone;
  channels: string[];
  sourcesCount: number | null;
  /** null = no pasa a una persona; si no, la cantidad de motivos (con «pide hablar con una persona»). */
  reasons: number | null;
}

/** Columna derecha (como el prototipo): avatar, nombre, tono, canales, fuentes y motivos para pedir ayuda. */
export default function WizardPreview({ name, templateName, tone, channels, sourcesCount, reasons }: WizardPreviewProps) {
  const { t, language } = useTranslation();
  const tp = (k: string, v?: Record<string, string | number>) => t(`agentWizard.preview.${k}`, v);
  const [open, setOpen] = useState(false);
  const shownName = name.trim() || tp('unnamed');
  const channelNames = channels.map((c) => t(`myAgents.channels.${c}`));
  const ChevronIcon = open ? ChevronUp : ChevronDown;

  return (
    <aside className={s.prev} aria-labelledby="wz-prev-title">
      <h2 id="wz-prev-title" className={s.prevTitle}>
        {tp('title')}
      </h2>
      <button type="button" className={s.prevToggle} aria-expanded={open} aria-controls="wz-prev-card" onClick={() => setOpen((o) => !o)}>
        {tp('toggle')}
        <ChevronIcon size={15} aria-hidden="true" />
      </button>
      <div id="wz-prev-card" className={s.card} data-open={open}>
        <span className={s.avatar} aria-hidden="true">
          {initialsOf(shownName)}
        </span>
        <span className={s.cardName}>{shownName}</span>
        <span className={s.cardSub}>{templateName ? tp('template', { name: templateName }) : tp('noTemplate')}</span>
        <dl className={s.kv}>
          <div>
            <dt>{tp('tone')}</dt>
            <dd>{t(`agentWizard.identity.tones.${tone}`)}</dd>
          </div>
          <div>
            <dt>{tp('channels')}</dt>
            <dd>
              {channelNames.length > 0
                ? new Intl.ListFormat(language === 'es' ? 'es' : 'en', { type: 'conjunction' }).format(channelNames)
                : tp('none')}
            </dd>
          </div>
          <div>
            <dt>{tp('sources')}</dt>
            <dd>{sourcesCount ?? '—'}</dd>
          </div>
          <div>
            <dt>{tp('help')}</dt>
            <dd>{reasons === null ? tp('noHandoff') : tp('reasons', { count: reasons })}</dd>
          </div>
        </dl>
      </div>
    </aside>
  );
}
