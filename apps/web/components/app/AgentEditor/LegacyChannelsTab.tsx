'use client';

import React from 'react';
import { Globe, Mail } from 'lucide-react';
import { FaWhatsapp, FaFacebookMessenger, FaInstagram, FaTelegram, FaTiktok } from 'react-icons/fa6';
import { PLAN_LIMITS } from '@gensmart/shared';
import Badge from '@/components/ui/Badge';
import Toggle from '@/components/ui/Toggle';
import WidgetCustomizer from '@/components/agents/WidgetCustomizer/WidgetCustomizer';
import WhatsAppConfig from '@/components/agents/WhatsAppConfig/WhatsAppConfig';
import MessengerConfig from '@/components/agents/MessengerConfig/MessengerConfig';
import InstagramConfig from '@/components/agents/InstagramConfig/InstagramConfig';
import TelegramConfig from '@/components/agents/TelegramConfig/TelegramConfig';
import EmailConfig from '@/components/agents/EmailConfig/EmailConfig';
import { useTranslation } from '@/hooks/useTranslation';
import type { PlanKey, WebConfig } from './editorFormat';
import styles from './LegacyChannelsTab.module.css';

export interface LegacyChannelsTabProps {
  agentId: string;
  plan: PlanKey;
  channels: string[];
  onToggle: (channel: string) => void;
  webConfig: WebConfig;
  onWidgetChange: (cfg: WebConfig) => void;
  onWidgetSaved: (cfg: WebConfig) => void;
}

/**
 * Pestaña Canales tal como estaba en el editor viejo (web-50 la mueve aquí sin cambios; web-51 la
 * rehace). Va dentro de un contenedor `.gsLegacy`.
 */
export default function LegacyChannelsTab({ agentId, plan, channels, onToggle, webConfig, onWidgetChange, onWidgetSaved }: LegacyChannelsTabProps) {
  const { t } = useTranslation();
  const planChannels = PLAN_LIMITS[plan].channels as readonly string[];

  const section = (
    id: string,
    icon: React.ReactNode,
    title: string,
    desc: string,
    body: React.ReactNode,
    toggleDisabled = !planChannels.includes(id)
  ) => (
    <div className={styles.channelSection}>
      <div className={styles.channelHeader}>
        <div className={styles.channelToggleRow}>
          <div className={styles.channelTitleRow}>
            {icon}
            <div>
              <div className={styles.settingsSectionTitle}>{title}</div>
              <span className={styles.channelDesc}>{desc}</span>
            </div>
          </div>
          <Toggle checked={channels.includes(id)} onChange={() => onToggle(id)} disabled={toggleDisabled} />
        </div>
      </div>
      {body}
    </div>
  );

  return (
    <div className={styles.channelsGrid}>
      {section(
        'web',
        <Globe size={24} className={styles.channelIcon} aria-hidden="true" />,
        t('agents.editor.channels.webWidget'),
        t('agents.editor.channels.webDesc'),
        channels.includes('web') ? (
          <div className={styles.channelBody}>
            <WidgetCustomizer agentId={agentId} initialConfig={webConfig} channels={channels} onChange={onWidgetChange} onSaved={onWidgetSaved} />
          </div>
        ) : (
          <p className={styles.channelOffHint}>{t('agents.editor.channels.webOffHint')}</p>
        ),
        false
      )}
      {section(
        'whatsapp',
        <FaWhatsapp size={24} className={styles.whatsappIcon} aria-hidden="true" />,
        t('agents.editor.channels.whatsapp'),
        t('agents.editor.channels.whatsappDesc'),
        <div className={styles.channelBody}>
          <WhatsAppConfig agentId={agentId} />
        </div>
      )}
      {section(
        'facebook',
        <FaFacebookMessenger size={24} className={styles.messengerIcon} aria-hidden="true" />,
        t('agents.editor.channels.messenger'),
        t('agents.editor.channels.messengerDesc'),
        <div className={styles.channelBody}>
          <MessengerConfig agentId={agentId} orgPlan={plan} />
        </div>
      )}
      {section(
        'instagram',
        <FaInstagram size={24} className={styles.instagramIcon} aria-hidden="true" />,
        t('agents.editor.channels.instagram'),
        t('agents.editor.channels.instagramDesc'),
        <div className={styles.channelBody}>
          <InstagramConfig agentId={agentId} orgPlan={plan} />
        </div>
      )}
      {section(
        'telegram',
        <FaTelegram size={24} className={styles.telegramIcon} aria-hidden="true" />,
        t('agents.editor.channels.telegram'),
        t('agents.editor.channels.telegramDesc'),
        <div className={styles.channelBody}>
          <TelegramConfig agentId={agentId} orgPlan={plan} />
        </div>
      )}
      {section(
        'email',
        <Mail size={24} className={styles.emailIcon} aria-hidden="true" />,
        t('agents.editor.channels.email'),
        t('agents.editor.channels.emailDesc'),
        <div className={styles.channelBody}>
          <EmailConfig agentId={agentId} orgPlan={plan} />
        </div>
      )}
      <div className={styles.channelSection}>
        <div className={styles.channelHeader}>
          <div className={styles.channelToggleRow}>
            <div className={styles.channelTitleRow}>
              <FaTiktok size={24} className={styles.tiktokIcon} aria-hidden="true" />
              <div>
                <div className={styles.settingsSectionTitle}>{t('agents.editor.channels.tiktok')}</div>
                <span className={styles.channelDesc}>{t('agents.editor.channels.tiktokDesc')}</span>
              </div>
            </div>
            <Badge variant="neutral">{t('agents.editor.channels.tiktokComingSoon')}</Badge>
          </div>
        </div>
      </div>
    </div>
  );
}
