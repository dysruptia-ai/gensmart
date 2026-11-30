'use client';

import React from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { useConversationAlerts } from '@/contexts/ConversationAlertsContext';
import { useTranslation } from '@/hooks/useTranslation';
import styles from './AlertSoundToggle.module.css';

export default function AlertSoundToggle() {
  const { soundEnabled, soundBlocked, toggleSound } = useConversationAlerts();
  const { t } = useTranslation();

  const label = !soundEnabled
    ? t('conversations.alerts.soundOff')
    : soundBlocked
      ? t('conversations.alerts.soundBlocked')
      : t('conversations.alerts.soundOn');

  return (
    <button
      type="button"
      data-alert-sound-control
      className={styles.button}
      onClick={toggleSound}
      aria-label={label}
      title={label}
      aria-pressed={soundEnabled}
    >
      {soundEnabled ? <Volume2 size={20} aria-hidden="true" /> : <VolumeX size={20} aria-hidden="true" />}
      {soundEnabled && soundBlocked && <span className={styles.dot} aria-hidden="true" />}
    </button>
  );
}
