'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Pencil, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import Checkbox from '../../Checkbox/Checkbox';
import InboxButton from '../../Inbox/InboxButton';
import TextButton from '../../TextButton/TextButton';
import CalendarFormDialog from '../../Calendars/CalendarFormDialog';
import type { CalendarRecord } from '../../Calendars/calendarForm';
import type { ToolForm } from './toolFormat';
import f from '../editorForm.module.css';
import styles from './Tools.module.css';

export interface SchedulingFieldsProps {
  agentId: string;
  form: ToolForm;
  set: (patch: Partial<ToolForm>) => void;
  notify: (text: string) => void;
}

/**
 * Agenda: los calendarios con casilla, crear y editar calendarios (con el diálogo común; desde web-56
 * también se gestionan en la Agenda) y las funciones que gana el agente.
 */
export default function SchedulingFields({ agentId, form, set, notify }: SchedulingFieldsProps) {
  const { t } = useTranslation();
  const ts = (key: string, values?: Record<string, string | number>) => t(`agentEditor.tools.scheduling.${key}`, values);
  const [calendars, setCalendars] = useState<CalendarRecord[] | null>(null);
  // undefined: cerrado; null: crear; un calendario: editarlo
  const [dialog, setDialog] = useState<CalendarRecord | null | undefined>(undefined);

  const load = () =>
    api
      .get<{ calendars: CalendarRecord[] }>('/api/calendars')
      .then((d) => setCalendars(d.calendars ?? []))
      .catch(() => setCalendars([]));

  useEffect(() => {
    void load();
  }, []);

  const openCreate = () => setDialog(null);
  const openEdit = (c: CalendarRecord) => setDialog(c);

  function onSaved(calendar: CalendarRecord, created: boolean) {
    // Como hoy: el calendario nuevo queda marcado en la herramienta
    if (created) set({ calendarIds: [...form.calendarIds, calendar.id] });
    notify(ts(created ? 'calendarCreated' : 'calendarUpdated'));
    setDialog(undefined);
    void load();
  }

  return (
    <>
      <fieldset className={styles.fieldset}>
        <legend className={f.label}>{ts('calendars')}</legend>
        <span className={f.help}>{ts('calendarsHint')}</span>
        {calendars === null ? (
          <span className={f.note}>{t('agentEditor.tools.loading')}</span>
        ) : calendars.length === 0 ? (
          <div className={styles.box}>
            <p className={f.note}>{ts('none')}</p>
            <span>
              <InboxButton variant="primary" icon={Plus} onClick={openCreate}>
                {ts('createCalendar')}
              </InboxButton>
            </span>
          </div>
        ) : (
          <>
            <ul className={styles.calList}>
              {calendars.map((c) => (
                <li key={c.id} className={styles.calRow}>
                  <Checkbox
                    checked={form.calendarIds.includes(c.id)}
                    onChange={() =>
                      set({ calendarIds: form.calendarIds.includes(c.id) ? form.calendarIds.filter((x) => x !== c.id) : [...form.calendarIds, c.id] })
                    }
                  >
                    {c.name}
                    <span className={styles.checkMeta}>{c.timezone ?? 'UTC'}</span>
                  </Checkbox>
                  <button type="button" className={styles.iconBtnNeutral} aria-label={ts('editCalendar', { name: c.name })} onClick={() => openEdit(c)}>
                    <Pencil size={15} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            <TextButton className={styles.addLink} onClick={openCreate}>
              <Plus size={13} aria-hidden="true" /> {ts('createCalendar')}
            </TextButton>
          </>
        )}
      </fieldset>
      <Link className={f.link} href="/dashboard/calendar">
        {ts('viewAppointments')}
      </Link>
      {form.calendarIds.length > 1 && <p className={f.help}>{ts('multi')}</p>}
      <div className={styles.box}>
        <p className={styles.boxTitle}>{ts('functions')}</p>
        <ul className={styles.fnList}>
          <li>
            <code className={styles.code}>check_availability(date{form.calendarIds.length > 1 ? ', calendar_id' : ''})</code> — {ts('check')}
          </li>
          <li>
            <code className={styles.code}>book_appointment(date, time, service, name{form.calendarIds.length > 1 ? ', calendar_id' : ''})</code> — {ts('book')}
          </li>
        </ul>
      </div>

      {dialog !== undefined && (
        <CalendarFormDialog
          editing={dialog}
          agentId={agentId}
          createLabel={ts('createAndSelect')}
          onClose={() => setDialog(undefined)}
          onSaved={onSaved}
        />
      )}
    </>
  );
}
