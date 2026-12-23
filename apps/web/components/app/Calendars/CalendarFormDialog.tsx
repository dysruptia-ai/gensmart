'use client';

import React, { useState } from 'react';
import { Save } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import InboxDialog from '../Inbox/InboxDialog';
import { useOrgInfo } from '../useOrgInfo';
import {
  BUFFER_MINUTES,
  LOCATION_MAX,
  calendarTimezoneOptions,
  SERVICE_LABEL_MAX,
  SLOT_DURATIONS,
  calendarBody,
  calendarFormFrom,
  newCalendarForm,
  toggleDay,
  type CalendarForm,
  type CalendarRecord,
} from './calendarForm';
import f from '../AgentEditor/editorForm.module.css';
import styles from './CalendarFormDialog.module.css';

export interface CalendarFormDialogProps {
  /** El calendario que se edita; null = crear uno. */
  editing: CalendarRecord | null;
  /** Al crear: el agente dueño (la herramienta Agenda del editor). Sin agente desde la Agenda. */
  agentId?: string;
  /** Texto del botón de crear ("Crear y marcar" en el editor, "Crear calendario" en la Agenda). */
  createLabel: string;
  onClose: () => void;
  onSaved: (calendar: CalendarRecord, created: boolean) => void;
}

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/**
 * Crear o editar un calendario (web-51b): los mismos campos, valores por defecto y validaciones de
 * producción. Lo usan la herramienta Agenda del editor del agente y el panel Calendarios de la Agenda.
 */
export default function CalendarFormDialog({ editing, agentId, createLabel, onClose, onSaved }: CalendarFormDialogProps) {
  const { t } = useTranslation();
  const ts = (key: string, values?: Record<string, string | number>) => t(`agentEditor.tools.scheduling.${key}`, values);
  const [form, setV] = useState<CalendarForm>(() => (editing ? calendarFormFrom(editing) : newCalendarForm()));
  // web-71b: uno nuevo toma la zona de la organización en cuanto llega (si nadie la eligió); editar no la toca
  const org = useOrgInfo();
  const [zoneChosen, setZoneChosen] = useState(false);
  const v: CalendarForm = editing || zoneChosen || !org?.timeZone ? form : { ...form, timezone: org.timeZone };
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const setCal = (patch: Partial<CalendarForm>) => setV((cur) => ({ ...cur, ...patch }));
  const nameMissing = !v.name.trim();

  async function save() {
    setTouched(true);
    if (nameMissing) return;
    setSaving(true);
    setServerError(null);
    try {
      if (editing) {
        const res = await api.put<{ calendar: CalendarRecord }>(`/api/calendars/${editing.id}`, calendarBody(v));
        onSaved(res.calendar, false);
      } else {
        const res = await api.post<{ calendar: CalendarRecord }>('/api/calendars', calendarBody(v, agentId));
        onSaved(res.calendar, true);
      }
    } catch (err) {
      setServerError(err instanceof ApiError && err.status !== 0 ? err.message : ts('calendarFailed'));
      setSaving(false);
    }
  }

  return (
    <InboxDialog
      title={editing ? ts('editTitle', { name: editing.name }) : ts('createTitle')}
      onClose={onClose}
      wide
      footer={
        <>
          <InboxButton onClick={onClose}>{t('common.cancel')}</InboxButton>
          <InboxButton variant="primary" icon={Save} loading={saving} onClick={() => void save()}>
            {editing ? ts('saveCalendar') : createLabel}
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
          <span className={f.label}>{ts('serviceLabel')}</span>
          <input
            className={f.input}
            value={v.serviceLabel}
            maxLength={SERVICE_LABEL_MAX}
            onChange={(e) => setCal({ serviceLabel: e.target.value })}
          />
          <span className={f.help}>{ts('serviceLabelHint')}</span>
        </label>
        <label className={f.field}>
          <span className={f.label}>{ts('location')}</span>
          <input className={f.input} value={v.location} maxLength={LOCATION_MAX} onChange={(e) => setCal({ location: e.target.value })} />
          <span className={f.help}>{ts('locationHint')}</span>
        </label>
        <label className={f.field}>
          <span className={f.label}>{ts('timezone')}</span>
          <select
            className={f.select}
            value={v.timezone}
            onChange={(e) => {
              setZoneChosen(true);
              setCal({ timezone: e.target.value });
            }}
          >
            {calendarTimezoneOptions(v.timezone).map((tz) => (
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
  );
}
