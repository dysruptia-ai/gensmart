'use client';

import React, { useState } from 'react';
import { CalendarX2, RotateCcw } from 'lucide-react';
import { PROACTIVE_MAX_ATTEMPTS } from '@gensmart/shared';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { formatDateTime } from '@/lib/formatters';
import InboxButton from './InboxButton';
import InboxNotice from './InboxNotice';

export interface ProactiveFollowupNoticeProps {
  conversationId: string;
  scheduledFor: string;
  attempt: number;
  /** Quien puede tomar el control (el plan lo permite): ve "Cancelar seguimiento". */
  canCancel: boolean;
  onCancelled: () => void;
  onFailed: () => void;
}

/**
 * web-99: la conversación tiene un intento de seguimiento proactivo programado. Línea discreta sobre el
 * compositor con la fecha y "Cancelar seguimiento".
 */
export default function ProactiveFollowupNotice({ conversationId, scheduledFor, attempt, canCancel, onCancelled, onFailed }: ProactiveFollowupNoticeProps) {
  const { t, language } = useTranslation();
  const [busy, setBusy] = useState(false);

  async function cancel() {
    setBusy(true);
    try {
      await api.post(`/api/conversations/${conversationId}/proactive/cancel`);
      onCancelled();
    } catch {
      onFailed();
    } finally {
      setBusy(false);
    }
  }

  return (
    <InboxNotice
      tone="info"
      icon={RotateCcw}
      slim
      action={
        canCancel ? (
          <InboxButton icon={CalendarX2} loading={busy} onClick={() => void cancel()}>
            {t('inbox.proactive.cancel')}
          </InboxButton>
        ) : undefined
      }
    >
      {t('inbox.proactive.scheduled', { when: formatDateTime(scheduledFor, language), attempt, max: PROACTIVE_MAX_ATTEMPTS })}
    </InboxNotice>
  );
}
