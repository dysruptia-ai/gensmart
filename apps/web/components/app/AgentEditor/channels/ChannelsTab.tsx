'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import type { ToastData } from '../../Inbox/InboxToast';
import type { WebConfig } from '../editorFormat';
import ChannelCard, { type ChannelIssueLite } from './ChannelCard';
import EmailCard from './EmailCard';
import MetaPageCard from './MetaPageCard';
import TelegramCard from './TelegramCard';
import WebChatCard from './WebChatCard';
import { TERMS_ANNEX_A_ANCHOR } from '@/lib/legal-routes';
import { absoluteUrl, publicPath } from '@/lib/site-routes';
import WhatsAppCard, { TEMPLATES_HREF } from './WhatsAppCard';
import WhatsAppCoexistenceCard from './WhatsAppCoexistenceCard';
import styles from './Channels.module.css';

export interface ChannelsTabProps {
  agentId: string;
  readOnly: boolean;
  channels: string[];
  /** Enciende o apaga el canal; guarda `agents.channels` al momento. */
  onToggle: (channel: string) => void;
  /** Los canales después de conectar o desconectar (la API agrega el canal al conectar). */
  onChannelsChange: (channels: string[]) => void;
  webConfig: WebConfig;
  onWebConfigChange: (cfg: WebConfig) => void;
  notify: (text: string, action?: ToastData['action']) => void;
  /** web-65: agente de demo de un socio ("Funciona con GenSmart" siempre encendido). */
  poweredByLocked?: boolean;
  aiNoticeLocked?: boolean;
  /** Agente de tienda Tiendanube: el widget ya está instalado, sin código para pegar. */
  autoInstalled?: boolean;
}

const FOCUSABLE = ['web', 'whatsapp', 'instagram', 'facebook', 'telegram', 'email'];

/**
 * Pestaña Canales (web-51): el chat web primero y una tarjeta por canal con su estado y el interruptor
 * «responde aquí». Los seis canales están en todos los planes. `?channel=` lleva el foco a esa tarjeta.
 */
export default function ChannelsTab({ agentId, readOnly, channels, onToggle, onChannelsChange, webConfig, onWebConfigChange, notify, poweredByLocked = false, aiNoticeLocked = false, autoInstalled = false }: ChannelsTabProps) {
  const { t, language } = useTranslation();
  const router = useRouter();
  const annexLang = language === 'es' ? 'es' : 'en';
  const annexUrl = `${absoluteUrl(publicPath('legalTerms', annexLang))}#${TERMS_ANNEX_A_ANCHOR[annexLang]}`;
  const searchParams = useSearchParams();
  const [issues, setIssues] = useState<(ChannelIssueLite & { agentId: string })[]>([]);

  // web-45: canal desconectado o permiso de Meta por vencer
  useEffect(() => {
    api
      .get<{ channelIssues?: (ChannelIssueLite & { agentId: string })[] }>('/api/conversations/counts')
      .then((d) => setIssues((d.channelIssues ?? []).filter((i) => i.agentId === agentId)))
      .catch(() => undefined);
  }, [agentId]);

  const focusChannel = searchParams.get('channel');
  useEffect(() => {
    if (!focusChannel || !FOCUSABLE.includes(focusChannel)) return;
    const el = document.getElementById(`channel-${focusChannel}`);
    el?.scrollIntoView({ block: 'center' });
    el?.focus();
  }, [focusChannel]);

  const refreshChannels = useCallback(() => {
    api
      .get<{ agent: { channels: string[] } }>(`/api/agents/${agentId}`)
      .then((d) => onChannelsChange(d.agent.channels ?? []))
      .catch(() => undefined);
  }, [agentId, onChannelsChange]);

  const issueOf = (ch: string) => issues.find((i) => i.channel === ch) ?? null;
  const toggleProps = (ch: string) => ({
    enabled: channels.includes(ch),
    readOnly,
    onToggle: (next: boolean) => {
      if (next !== channels.includes(ch)) onToggle(ch);
    },
  });

  return (
    <div className={styles.wrap}>
      <p className={styles.intro}>{t('agentEditor.channels.intro')}</p>
      {/* web-70: en los otros canales el aviso de IA lo pone el negocio (textos modelo del Anexo A) */}
      <p className={styles.intro}>
        {t('agentEditor.channels.aiNotice.text')}{' '}
        <a className={styles.introLink} href={annexUrl} target="_blank" rel="noopener noreferrer">
          {t('agentEditor.channels.aiNotice.link')}
        </a>
      </p>
      <WebChatCard
        agentId={agentId}
        enabled={channels.includes('web')}
        readOnly={readOnly}
        value={webConfig}
        onChange={onWebConfigChange}
        onToggle={(next) => {
          if (next !== channels.includes('web')) onToggle('web');
        }}
        notify={notify}
        poweredByLocked={poweredByLocked}
        aiNoticeLocked={aiNoticeLocked}
        autoInstalled={autoInstalled}
      />
      <div className={styles.grid}>
        <WhatsAppCard
          agentId={agentId}
          {...toggleProps('whatsapp')}
          issue={issueOf('whatsapp')}
          onConnectionChange={refreshChannels}
          notify={notify}
          onOpenTemplates={() => router.push(TEMPLATES_HREF)}
        />
        <WhatsAppCoexistenceCard agentId={agentId} readOnly={readOnly} onConnectionChange={refreshChannels} notify={notify} />
        <MetaPageCard channel="instagram" agentId={agentId} {...toggleProps('instagram')} issue={issueOf('instagram')} onConnectionChange={refreshChannels} notify={notify} />
        <MetaPageCard channel="facebook" agentId={agentId} {...toggleProps('facebook')} issue={issueOf('facebook')} onConnectionChange={refreshChannels} notify={notify} />
        <TelegramCard agentId={agentId} {...toggleProps('telegram')} issue={issueOf('telegram')} onConnectionChange={refreshChannels} notify={notify} />
        <EmailCard agentId={agentId} {...toggleProps('email')} onConnectionChange={refreshChannels} notify={notify} />
        <ChannelCard id="tiktok" colorVar="--app-line" name="TikTok" state="soon">
          <span>{t('agentEditor.channels.tiktok')}</span>
        </ChannelCard>
      </div>
    </div>
  );
}
