'use client';

import React, { useState } from 'react';
import { Bot, Smartphone } from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from './InboxButton';
import InboxNotice from './InboxNotice';
import { clockTime } from './inboxFormat';

export interface OwnerActiveNoticeProps {
  conversationId: string;
  /** `humanActiveUntil` de la conversación (en el futuro: quien la muestra lo comprueba con su reloj). */
  until: string;
  onResumed: () => void;
  onFailed: () => void;
}

/**
 * web-97 (coexistencia): el dueño está respondiendo desde la app WhatsApp Business. Aviso sobre el
 * compositor con la hora en que el agente retoma y "Que el agente retome ahora".
 */
export default function OwnerActiveNotice({ conversationId, until, onResumed, onFailed }: OwnerActiveNoticeProps) {
  const { t, language } = useTranslation();
  const [busy, setBusy] = useState(false);

  async function resume() {
    setBusy(true);
    try {
      await api.post(`/api/conversations/${conversationId}/resume-agent`);
      onResumed();
    } catch {
      onFailed();
    } finally {
      setBusy(false);
    }
  }

  return (
    <InboxNotice
      tone="info"
      icon={Smartphone}
      slim
      action={
        <InboxButton icon={Bot} loading={busy} onClick={() => void resume()}>
          {t('inbox.businessApp.resumeNow')}
        </InboxButton>
      }
    >
      {t('inbox.businessApp.ownerActive', { time: clockTime(until, language) })}
    </InboxNotice>
  );
}
