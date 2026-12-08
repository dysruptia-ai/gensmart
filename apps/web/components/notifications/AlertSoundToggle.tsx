'use client';

import React from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { useConversationAlerts } from '@/contexts/ConversationAlertsContext';
import { useTranslation } from '@/hooks/useTranslation';
import styles from './AlertSoundToggle.module.css';

interface AlertSoundToggleProps {
  /**
   * Class of an own tooltip (compact rail): when given, the state text is rendered in a sibling span with this
   * class instead of the native `title`, so the parent's `.tip:hover > .tooltip` rule can show it.
   */
  tooltipClassName?: string;
}

export default function AlertSoundToggle({ tooltipClassName }: AlertSoundToggleProps) {
  const { soundEnabled, soundBlocked, toggleSound } = useConversationAlerts();
  const { t } = useTranslation();

  const label = !soundEnabled
    ? t('conversations.alerts.soundOff')
    : soundBlocked
      ? t('conversations.alerts.soundBlocked')
      : t('conversations.alerts.soundOn');

  return (
    <>
      <button
        type="button"
        data-alert-sound-control
        className={styles.button}
        onClick={toggleSound}
        aria-label={t('conversations.alerts.soundLabel')}
        title={tooltipClassName ? undefined : label}
        aria-pressed={soundEnabled}
      >
        {soundEnabled ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
        {soundEnabled && soundBlocked && <span className={styles.dot} aria-hidden="true" />}
      </button>
      {tooltipClassName && (
        <span className={tooltipClassName} aria-hidden="true">
          {label}
        </span>
      )}
    </>
  );
}
