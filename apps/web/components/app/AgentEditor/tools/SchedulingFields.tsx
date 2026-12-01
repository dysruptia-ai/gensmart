'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Pencil, Plus, Save } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import Checkbox from '../../Checkbox/Checkbox';
import InboxButton from '../../Inbox/InboxButton';
import InboxDialog from '../../Inbox/InboxDialog';
import TextButton from '../../TextButton/TextButton';
import {
  BUFFER_MINUTES,
  CALENDAR_TIMEZONES,
  DEFAULT_CALENDAR_FORM,
  SLOT_DURATIONS,
  calendarBody,
  calendarFormFrom,
  toggleDay,
  type CalendarForm,
  type CalendarRecord,
  type ToolForm,
} from './toolFormat';
import f from '../editorForm.module.css';
import styles from './Tools.module.css';

export interface SchedulingFieldsProps {
  agentId: string;
  form: ToolForm;
  set: (patch: Partial<ToolForm>) => void;
  notify: (text: string) => void;
}

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/**
 * Agenda: los calendarios con casilla, crear y editar calendarios (como en producción, es el único lugar
 * donde se crean) y las funciones que gana el agente.
 */
export default function SchedulingFields({ agentId, form, set, notify }: SchedulingFieldsProps) {
  const { t } = useTranslation();
  const ts = (key: string, values?: Record<string, string | number>) => t(`agentEditor.tools.scheduling.${key}`, values);
  const [calendars, setCalendars] = useState<CalendarRecord[] | null>(null);
  const [dialog, setDialog] = useState<{ editing: CalendarRecord | null; value: CalendarForm } | null>(null);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const load = () =>
    api
      .get<{ calendars: CalendarRecord[] }>('/api/calendars')
      .then((d) => setCalendars(d.calendars ?? []))
      .catch(() => setCalendars([]));

  useEffect(() => {
    void load();
  }, []);

  function openCreate() {
    setTouched(false);
    setServerError(null);
    setDialog({ editing: null, value: { ...DEFAULT_CALENDAR_FORM } });
  }

  function openEdit(c: CalendarRecord) {
    setTouched(false);
    setServerError(null);
    setDialog({ editing: c, value: calendarFormFrom(c) });
  }

  const setCal = (patch: Partial<CalendarForm>) => setDialog((d) => (d ? { ...d, value: { ...d.value, ...patch } } : d));
  const nameMissing = !!dialog && !dialog.value.name.trim();

  async function saveCalendar() {
    if (!dialog) return;
    setTouched(true);
    if (nameMissing) return;
    setSaving(true);
    setServerError(null);
    try {
      if (dialog.editing) {
        await api.put(`/api/calendars/${dialog.editing.id}`, calendarBody(dialog.value));
        notify(ts('calendarUpdated'));
      } else {
        const res = await api.post<{ calendar: CalendarRecord }>('/api/calendars', calendarBody(dialog.value, agentId));
        // Como hoy: el calendario nuevo queda marcado en la herramienta
        set({ calendarIds: [...form.calendarIds, res.calendar.id] });
        notify(ts('calendarCreated'));
      }
      setDialog(null);
      await load();
    } catch (err) {
      setServerError(err instanceof ApiError && err.status !== 0 ? err.message : ts('calendarFailed'));
    } finally {
      setSaving(false);
    }
  }

  const v = dialog?.value;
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
            <code className={styles.code}>book_appointment(date, time, name{form.calendarIds.length > 1 ? ', calendar_id' : ''})</code> — {ts('book')}
          </li>
        </ul>
      </div>

      {dialog && v && (
        <InboxDialog
          title={dialog.editing ? ts('editTitle', { name: dialog.editing.name }) : ts('createTitle')}
          onClose={() => setDialog(null)}
          wide
          footer={
            <>
              <InboxButton onClick={() => setDialog(null)}>{t('common.cancel')}</InboxButton>
              <InboxButton variant="primary" icon={Save} loading={saving} onClick={() => void saveCalendar()}>
                {dialog.editing ? ts('saveCalendar') : ts('createAndSelect')}
              </InboxButton>
            </>
          }
        >
          <div className={f.stack}>
            {serverError && (
              <p className={f.error} role="alert">
                {serverError}
              </p>
            )}
            <label className={f.field}>
              <span className={f.label}>{ts('name')}</span>
              <input
                className={f.input}
                value={v.name}
                placeholder={ts('namePlaceholder')}
                aria-invalid={(touched && nameMissing) || undefined}
                data-autofocus
                onChange={(e) => setCal({ name: e.target.value })}
              />
              {touched && nameMissing && <span className={f.error}>{ts('nameRequired')}</span>}
            </label>
            <label className={f.field}>
              <span className={f.label}>{ts('timezone')}</span>
              <select className={f.select} value={v.timezone} onChange={(e) => setCal({ timezone: e.target.value })}>
                {CALENDAR_TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className={styles.fieldset}>
              <legend className={f.label}>{ts('days')}</legend>
              <span className={styles.days}>
                {DAYS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={styles.day}
                    aria-pressed={v.availableDays.includes(d)}
                    onClick={() => setCal({ availableDays: toggleDay(v.availableDays, d) })}
                  >
                    {ts(`dayShort.${d}`)}
                  </button>
                ))}
              </span>
            </fieldset>
            <div className={f.row}>
              <label className={f.field}>
                <span className={f.label}>{ts('start')}</span>
                <input className={f.input} type="time" value={v.startHour} onChange={(e) => setCal({ startHour: e.target.value })} />
              </label>
              <label className={f.field}>
                <span className={f.label}>{ts('end')}</span>
                <input className={f.input} type="time" value={v.endHour} onChange={(e) => setCal({ endHour: e.target.value })} />
              </label>
            </div>
            <div className={f.row}>
              <label className={f.field}>
                <span className={f.label}>{ts('slot')}</span>
                <select className={f.select} value={v.slotDuration} onChange={(e) => setCal({ slotDuration: Number(e.target.value) })}>
                  {SLOT_DURATIONS.map((m) => (
                    <option key={m} value={m}>
                      {ts('minutes', { count: m })}
                    </option>
                  ))}
                </select>
              </label>
              <label className={f.field}>
                <span className={f.label}>{ts('buffer')}</span>
                <select className={f.select} value={v.bufferMinutes} onChange={(e) => setCal({ bufferMinutes: Number(e.target.value) })}>
                  {BUFFER_MINUTES.map((m) => (
                    <option key={m} value={m}>
                      {ts('minutes', { count: m })}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className={f.field}>
              <span className={f.label}>{ts('maxAdvance')}</span>
              <input
                className={f.input}
                type="number"
                min={1}
                max={365}
                value={v.maxAdvanceDays}
                onChange={(e) => setCal({ maxAdvanceDays: Number(e.target.value) })}
              />
              <span className={f.help}>{ts('maxAdvanceHint')}</span>
            </label>
            <label className={f.field}>
              <span className={f.label}>{ts('notifyEmail')}</span>
              <input
                className={f.input}
                type="email"
                value={v.notificationEmail}
                placeholder="email@example.com"
                onChange={(e) => setCal({ notificationEmail: e.target.value })}
              />
              <span className={f.help}>{ts('notifyEmailHint')}</span>
            </label>
          </div>
        </InboxDialog>
      )}
    </>
  );
}
