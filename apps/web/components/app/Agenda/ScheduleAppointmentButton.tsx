'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarPlus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import InboxDialog from '../Inbox/InboxDialog';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import type { CalendarRecord } from '../Calendars/calendarForm';
import AppointmentDialog from './AppointmentDialog';
import type { AppointmentPreset } from './agendaFormat';
import styles from './AppointmentDialog.module.css';

export interface ScheduleAppointmentButtonProps {
  /** Contacto (y agente y conversación) que llegan ya elegidos al formulario de "Nueva cita". */
  preset: AppointmentPreset;
  compactLabel?: boolean;
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * web-77: "Agendar cita" desde la ficha del contacto y desde la Bandeja. Abre el mismo formulario de la
 * Agenda con el contacto (y el agente de la conversación) ya elegidos. Los calendarios se cargan al abrir.
 */
export default function ScheduleAppointmentButton({ preset, compactLabel }: ScheduleAppointmentButtonProps) {
  const { t } = useTranslation();
  const { isSuspended } = useAuth();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'open' | 'none' | 'error'>('idle');
  const [calendars, setCalendars] = useState<CalendarRecord[]>([]);
  const [toast, setToast] = useState<ToastData | null>(null);

  async function open() {
    setState('loading');
    try {
      const d = await api.get<{ calendars: CalendarRecord[] }>('/api/calendars');
      const list = d.calendars ?? [];
      setCalendars(list);
      setState(list.length ? 'open' : 'none');
    } catch {
      setState('error');
    }
  }

  return (
    <>
      <InboxButton
        ref={buttonRef}
        icon={CalendarPlus}
        loading={state === 'loading'}
        disabled={isSuspended || state === 'loading'}
        onClick={() => void open()}
        compactLabel={compactLabel}
      >
        {t('agenda.appointment.book')}
      </InboxButton>

      {state === 'open' && (
        <AppointmentDialog
          appointment={null}
          defaultDate={todayIso()}
          calendars={calendars}
          preset={preset}
          onClose={() => setState('idle')}
          onSaved={(message) => {
            setState('idle');
            setToast({ id: Date.now(), text: message });
          }}
        />
      )}
      {(state === 'none' || state === 'error') && (
        <InboxDialog
          title={t('agenda.appointment.newTitle')}
          onClose={() => setState('idle')}
          returnFocusRef={buttonRef}
          footer={
            <InboxButton onClick={() => setState('idle')} data-autofocus>
              {t('agenda.appointment.close')}
            </InboxButton>
          }
        >
          <p className={styles.note} role={state === 'error' ? 'alert' : undefined}>
            {state === 'none' ? t('agenda.appointment.needCalendar') : t('agenda.appointment.calendarsFailed')}
          </p>
          {state === 'none' && (
            <Link href="/dashboard/calendar" className={styles.factLink}>
              {t('agenda.appointment.goToAgenda')}
            </Link>
          )}
        </InboxDialog>
      )}
      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}
