'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarCheck, ExternalLink, Save, XCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import { zoneName } from '@/lib/org-time';
import InboxButton from '../Inbox/InboxButton';
import InboxDialog from '../Inbox/InboxDialog';
import type { CalendarRecord } from '../Calendars/calendarForm';
import {
  APPOINTMENT_STATUSES,
  appointmentContactHref,
  appointmentContactLabel,
  appointmentCreateBody,
  appointmentTime,
  appointmentUpdateBody,
  cancelledKey,
  dayTitle,
  appointmentDay,
  durationMinutes,
  slotLabel,
  wallClockToUtc,
  type AgendaAppointment,
  type AppointmentContactChoice,
  type AppointmentPreset,
  type RescheduleOffer,
} from './agendaFormat';
import AppointmentMarks from './AppointmentMarks';
import ContactPicker from './ContactPicker';
import f from '../AgentEditor/editorForm.module.css';
import styles from './AppointmentDialog.module.css';

interface TimeSlot {
  start: string;
  end: string;
}

export interface AppointmentDialogProps {
  /** La cita que se abre; null = nueva. */
  appointment: AgendaAppointment | null;
  /** AAAA-MM-DD del día elegido (nueva cita). */
  defaultDate: string;
  calendars: CalendarRecord[];
  /** web-77: contacto, agente y conversación ya elegidos (desde la ficha del contacto o la Bandeja). */
  preset?: AppointmentPreset;
  onClose: () => void;
  onSaved: (message: string) => void;
}

/**
 * Nueva cita (título, calendario, fecha, horarios libres de `/available-slots` como botones, descripción)
 * o una existente (título, descripción y estado; la fecha y la hora no se cambian; Cancelar cita), como
 * producción. web-56: al abrir una cita se carga su descripción y al guardar se manda solo lo que cambió.
 */
export default function AppointmentDialog({ appointment, defaultDate, calendars, preset, onClose, onSaved }: AppointmentDialogProps) {
  const { t, language } = useTranslation();
  const { isSuspended } = useAuth();
  const ta = (key: string, values?: Record<string, string | number>) => t(`agenda.appointment.${key}`, values);
  const editing = appointment !== null;

  const [title, setTitle] = useState(appointment?.title ?? '');
  const [description, setDescription] = useState(appointment?.description ?? '');
  const [status, setStatus] = useState(appointment?.status ?? 'scheduled');
  const [calendarId, setCalendarId] = useState(calendars[0]?.id ?? '');
  const [date, setDate] = useState(defaultDate);
  // web-77: para quién es (opcional) y qué agente; no se crean contactos desde aquí
  const [contact, setContact] = useState<AppointmentContactChoice | null>(preset?.contact ?? null);
  const [agentId, setAgentId] = useState(preset?.agentId ?? '');
  const [agents, setAgents] = useState<Array<{ id: string; name: string }> | null>(null);
  // Horarios libres por calendario y fecha: lo cargado vale solo para su clave (sin setState en el efecto)
  const [loadedSlots, setLoadedSlots] = useState<{ key: string; slots: TimeSlot[]; error: boolean }>({ key: '', slots: [], error: false });
  const [picked, setPicked] = useState<{ key: string; start: string }>({ key: '', start: '' });
  const [saving, setSaving] = useState<'save' | 'cancel' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const slotRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const calendar = calendars.find((c) => c.id === calendarId) ?? null;
  const calTz = calendar?.timezone || 'UTC';
  const minutes = Number(calendar?.slot_duration) || 30;

  // Horarios libres del calendario y la fecha (solo al crear), como producción
  const slotsKey = !editing && calendarId && /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${calendarId}|${date}` : '';
  useEffect(() => {
    if (!slotsKey) return;
    let alive = true;
    api
      .get<{ slots: TimeSlot[] }>(`/api/appointments/available-slots?calendar_id=${encodeURIComponent(calendarId)}&date=${date}`)
      .then((d) => alive && setLoadedSlots({ key: slotsKey, slots: d.slots ?? [], error: false }))
      .catch(() => alive && setLoadedSlots({ key: slotsKey, slots: [], error: true }));
    return () => {
      alive = false;
    };
  }, [slotsKey, calendarId, date]);
  // Agentes de la organización para el selector (solo al crear)
  useEffect(() => {
    if (editing) return;
    let alive = true;
    api
      .get<{ agents: Array<{ id: string; name: string }> }>('/api/agents?limit=100')
      .then((d) => alive && setAgents((d.agents ?? []).map((a) => ({ id: a.id, name: a.name }))))
      .catch(() => alive && setAgents([]));
    return () => {
      alive = false;
    };
  }, [editing]);

  const slots = slotsKey && loadedSlots.key === slotsKey ? loadedSlots.slots : null;
  const slotsError = !!slots && loadedSlots.error;
  // Como producción: el primer horario libre queda elegido
  const slot = picked.key === slotsKey && slots?.some((x) => x.start === picked.start) ? picked.start : (slots?.[0]?.start ?? '');
  const setSlot = (start: string) => setPicked({ key: slotsKey, start });

  function onSlotKey(e: React.KeyboardEvent, index: number) {
    if (!slots) return;
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (index + step + slots.length) % slots.length;
    setSlot(slots[next]!.start);
    slotRefs.current[next]?.focus();
  }

  async function save() {
    setTouched(true);
    setError(null);
    if (!title.trim()) return;
    if (!editing && (!calendarId || !date || !slot)) {
      setError(ta('missing'));
      return;
    }
    setSaving('save');
    try {
      if (appointment) {
        const body = appointmentUpdateBody(appointment, { title, description, status });
        if (body) {
          const r = await api.put<{ rescheduleOffer?: RescheduleOffer }>(`/api/appointments/${appointment.id}`, body);
          onSaved(ta(r?.rescheduleOffer && r.rescheduleOffer.status !== 'off' ? cancelledKey(r.rescheduleOffer) : 'updated'));
        } else {
          onClose();
        }
      } else {
        const start = wallClockToUtc(date, slot, calTz);
        const end = new Date(new Date(start).getTime() + minutes * 60000).toISOString();
        await api.post(
          '/api/appointments',
          appointmentCreateBody({
            calendarId,
            title,
            description,
            startTime: start,
            endTime: end,
            contactId: contact?.id ?? null,
            agentId: agentId || null,
            // La conversación solo acompaña al contacto con el que llegó
            conversationId: contact && contact.id === preset?.contact?.id ? (preset?.conversationId ?? null) : null,
          })
        );
        onSaved(ta('booked'));
      }
    } catch (err) {
      setError(err instanceof ApiError && err.status !== 0 && err.message ? err.message : ta('saveFailed'));
      setSaving(null);
    }
  }

  async function cancelAppointment() {
    if (!appointment) return;
    setSaving('cancel');
    setError(null);
    try {
      const r = await api.delete<{ rescheduleOffer?: RescheduleOffer }>(`/api/appointments/${appointment.id}`);
      onSaved(ta(cancelledKey(r?.rescheduleOffer)));
    } catch {
      setError(ta('cancelFailed'));
      setSaving(null);
    }
  }

  const titleMissing = touched && !title.trim();
  const when = appointment
    ? (() => {
        const d = appointmentDay(appointment);
        return `${dayTitle(d.year, d.month, d.day, language)} · ${appointmentTime(appointment, language)} · ${t('agenda.day.minutes', {
          count: durationMinutes(appointment),
        })} · ${t('agenda.zone', { zone: zoneName(appointment.calendar_timezone || 'UTC') })}`;
      })()
    : '';

  return (
    <InboxDialog
      title={editing ? ta('editTitle') : ta('newTitle')}
      onClose={onClose}
      footer={
        <div className={styles.footer}>
          {appointment && appointment.status !== 'cancelled' && (
            <InboxButton variant="danger" icon={XCircle} loading={saving === 'cancel'} disabled={isSuspended || saving !== null} onClick={() => void cancelAppointment()}>
              {ta('cancel')}
            </InboxButton>
          )}
          <span className={styles.spacer} />
          <InboxButton onClick={onClose} disabled={saving !== null}>
            {ta('close')}
          </InboxButton>
          <InboxButton
            variant="primary"
            icon={editing ? Save : CalendarCheck}
            loading={saving === 'save'}
            disabled={isSuspended || saving !== null}
            onClick={() => void save()}
          >
            {editing ? ta('save') : ta('book')}
          </InboxButton>
        </div>
      }
    >
      <div className={f.stack}>
        {error && (
          <p className={f.error} role="alert">
            {error}
          </p>
        )}
        <label className={f.field}>
          <span className={f.label}>{ta('title')}</span>
          <input
            className={f.input}
            value={title}
            placeholder={ta('titlePlaceholder')}
            maxLength={255}
            aria-invalid={titleMissing || undefined}
            data-autofocus
            onChange={(e) => setTitle(e.target.value)}
          />
          {titleMissing && <span className={f.error}>{ta('titleRequired')}</span>}
        </label>

        {appointment ? (
          <dl className={styles.facts}>
            <div>
              <dt>{ta('when')}</dt>
              <dd>
                {when}
                <AppointmentMarks appointment={appointment} />
              </dd>
            </div>
            {appointment.calendar_name && (
              <div>
                <dt>{ta('calendar')}</dt>
                <dd>{appointment.calendar_name}</dd>
              </div>
            )}
            <div>
              <dt>{ta('contact')}</dt>
              <dd>
                {(() => {
                  const label = appointmentContactLabel(appointment);
                  const href = appointmentContactHref(appointment);
                  if (!label) return ta('noContact');
                  return href ? (
                    <Link href={href} className={styles.factLink}>
                      {label}
                      <ExternalLink size={12} aria-hidden="true" />
                    </Link>
                  ) : (
                    label
                  );
                })()}
                {appointment.contact_phone && appointment.contact_name && <> · {appointment.contact_phone}</>}
              </dd>
            </div>
            <div>
              <dt>{ta('agent')}</dt>
              <dd>{appointment.agent_name || ta('noAgent')}</dd>
            </div>
          </dl>
        ) : (
          <>
            <div className={f.row}>
              <label className={f.field}>
                <span className={f.label}>{ta('calendar')}</span>
                <select className={f.select} value={calendarId} onChange={(e) => setCalendarId(e.target.value)}>
                  {calendars.map((c) => (
                    <option key={c.id} value={c.id}>
                      {ta('calendarOption', { name: c.name, minutes: Number(c.slot_duration) || 30 })}
                    </option>
                  ))}
                </select>
              </label>
              <label className={f.field}>
                <span className={f.label}>{ta('date')}</span>
                <input className={f.input} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
            </div>
            <ContactPicker value={contact} onChange={setContact} />
            <label className={f.field}>
              <span className={f.label}>{ta('agentOptional')}</span>
              <select className={f.select} value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                <option value="">{ta('noAgent')}</option>
                {/* El agente que llega elegido sale aunque la lista aún no cargue */}
                {agentId && !(agents ?? []).some((a) => a.id === agentId) && <option value={agentId}>{ta('agent')}</option>}
                {(agents ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className={styles.slots}>
              <legend className={f.label}>
                {ta('slots')} · {t('agenda.zone', { zone: zoneName(calTz) })}
              </legend>
              {!date ? (
                <p className={f.note}>{ta('pickDate')}</p>
              ) : slots === null ? (
                <p className={f.note} role="status">
                  {ta('slotsLoading')}
                </p>
              ) : slotsError ? (
                <p className={f.error} role="alert">
                  {ta('slotsError')}
                </p>
              ) : slots.length === 0 ? (
                <p className={f.note} role="status">
                  {ta('noSlots')}
                </p>
              ) : (
                <div role="radiogroup" aria-label={ta('slots')} className={styles.slotGrid}>
                  {slots.map((s, i) => {
                    const checked = s.start === slot;
                    return (
                      <button
                        key={s.start}
                        ref={(el) => {
                          slotRefs.current[i] = el;
                        }}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        tabIndex={checked || (!slot && i === 0) ? 0 : -1}
                        className={styles.slot}
                        onClick={() => setSlot(s.start)}
                        onKeyDown={(e) => onSlotKey(e, i)}
                      >
                        {slotLabel(s.start, language)}
                      </button>
                    );
                  })}
                </div>
              )}
              <span className={f.help}>{ta('slotsHint', { minutes })}</span>
            </fieldset>
          </>
        )}

        <label className={f.field}>
          <span className={f.label}>{ta('description')}</span>
          <textarea
            className={f.textarea}
            rows={3}
            value={description}
            placeholder={ta('descriptionPlaceholder')}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>

        {appointment && (
          <label className={f.field}>
            <span className={f.label}>{ta('status')}</span>
            <select className={f.select} value={status} onChange={(e) => setStatus(e.target.value)}>
              {APPOINTMENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`agenda.status.${s}`)}
                </option>
              ))}
            </select>
          </label>
        )}

        <p className={styles.note}>{ta('fixedNote')}</p>
      </div>
    </InboxDialog>
  );
}
