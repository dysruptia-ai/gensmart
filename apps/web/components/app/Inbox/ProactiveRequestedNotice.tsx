'use client';

import React from 'react';
import { CalendarClock } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { formatDateTime } from '@/lib/formatters';
import InboxNotice from './InboxNotice';

/** web-104b: el cliente pidió que le escribieran a esta hora y el seguimiento no puede: le toca a una persona. */
export default function ProactiveRequestedNotice({ at }: { at: string }) {
  const { t, language } = useTranslation();
  return (
    <InboxNotice tone="warn" icon={CalendarClock} slim>
      {t('inbox.proactive.requested', { when: formatDateTime(at, language) })}
    </InboxNotice>
  );
}
