'use client';

import React, { useId, useState } from 'react';
import { Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { useAuth } from '@/contexts/AuthContext';
import { zoneName } from '@/lib/org-time';
import InboxButton from '../Inbox/InboxButton';
import InboxDialog from '../Inbox/InboxDialog';
import CalendarFormDialog from '../Calendars/CalendarFormDialog';
import type { CalendarRecord } from '../Calendars/calendarForm';
import { daysSummary } from './agendaFormat';
import styles from './AgendaScreen.module.css';

export interface CalendarsPanelProps {
  calendars: CalendarRecord[] | null;
  error: boolean;
  onRetry: () => void;
  /** Recargar calendarios y citas (crear, editar o borrar cambia los dos). */
  onChanged: () => void;
  notify: (text: string) => void;
  onClose: () => void;
  /** Abrir directo en "Crear calendario" (el vacío de la Agenda). */
  startCreating?: boolean;
}

type Mode = { kind: 'list' } | { kind: 'form'; editing: CalendarRecord | null } | { kind: 'delete'; calendar: CalendarRecord };

/**
 * Calendarios desde la Agenda (web-56): la lista (nombre, zona, días y horario, duración, agente) con
 * Crear, Editar y Borrar. Crear y editar usan el mismo diálogo que la herramienta Agenda del editor.
 * Borrar dice lo que hace `deleteCalendar`: sus citas se borran con él (ON DELETE CASCADE).
 */
export default function CalendarsPanel({ calendars, error, onRetry, onChanged, notify, onClose, startCreating }: CalendarsPanelProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  // web-59: borrar un calendario (y sus citas) es solo de owner y admin. Crear y editar siguen abiertos.
  const canDelete = user?.role === 'owner' || user?.role === 'admin';
  const tc = (key: string, values?: Record<string, string | number>) => t(`agenda.calendars.${key}`, values);
  const [mode, setMode] = useState<Mode>(startCreating ? { kind: 'form', editing: null } : { kind: 'list' });
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteTextId = useId();
  const dayShort = (d: number) => t(`agentEditor.tools.scheduling.dayShort.${d}`);

  if (mode.kind === 'form') {
    return (
      <CalendarFormDialog
        editing={mode.editing}
        createLabel={tc('create')}
        onClose={() => (startCreating && !mode.editing ? onClose() : setMode({ kind: 'list' }))}
        onSaved={(_cal, created) => {
          notify(tc(created ? 'created' : 'updated'));
          onChanged();
          if (startCreating && created) onClose();
          else setMode({ kind: 'list' });
        }}
      />
    );
  }

  if (mode.kind === 'delete' && canDelete) {
    const count = Number(mode.calendar.appointment_count ?? 0);
    const doDelete = async () => {
      setDeleting(true);
      setDeleteError(null);
      try {
        await api.delete(`/api/calendars/${mode.calendar.id}`);
        notify(tc('deleted'));
        onChanged();
        setMode({ kind: 'list' });
      } catch {
        setDeleteError(tc('deleteFailed'));
      } finally {
        setDeleting(false);
      }
    };
    return (
      <InboxDialog
        role="alertdialog"
        describedBy={deleteTextId}
        title={tc('deleteTitle', { name: mode.calendar.name })}
        onClose={() => setMode({ kind: 'list' })}
        footer={
          <>
            <InboxButton onClick={() => setMode({ kind: 'list' })} disabled={deleting}>
              {t('common.cancel')}
            </InboxButton>
            <InboxButton variant="danger" icon={Trash2} loading={deleting} onClick={() => void doDelete()}>
              {tc('deleteConfirm')}
            </InboxButton>
          </>
        }
      >
        <div id={deleteTextId} className={styles.deleteText}>
          {deleteError && (
            <p className={styles.formError} role="alert">
              {deleteError}
            </p>
          )}
          <p>{count > 0 ? tc('deleteText', { count }) : tc('deleteTextNone')}</p>
          <p>{tc('deleteAgents')}</p>
        </div>
      </InboxDialog>
    );
  }

  return (
    <InboxDialog
      title={tc('title')}
      onClose={onClose}
      wide
      footer={
        <>
          <InboxButton onClick={onClose}>{t('agenda.appointment.close')}</InboxButton>
          <InboxButton variant="primary" icon={Plus} onClick={() => setMode({ kind: 'form', editing: null })}>
            {tc('create')}
          </InboxButton>
        </>
      }
    >
      <p className={styles.panelIntro}>{tc('intro')}</p>
      {!canDelete && <p className={styles.panelIntro}>{tc('onlyManagersDelete')}</p>}
      {error && !calendars ? (
        <div className={styles.calState} role="alert">
          <p>{tc('loadError')}</p>
          <InboxButton icon={RotateCcw} onClick={onRetry}>
            {t('today.retry')}
          </InboxButton>
        </div>
      ) : !calendars ? (
        <p className={styles.calState} role="status">
          {tc('loading')}
        </p>
      ) : calendars.length === 0 ? (
        <p className={styles.calState}>{tc('none')}</p>
      ) : (
        <ul className={styles.calList}>
          {calendars.map((c) => {
            const hours = c.available_hours ? tc('hours', { start: c.available_hours.start, end: c.available_hours.end }) : '';
            const days = daysSummary(c.available_days, dayShort);
            return (
              <li key={c.id} className={styles.calItem}>
                <div className={styles.calInfo}>
                  <b className={styles.calName}>{c.name}</b>
                  <span className={styles.calMeta}>
                    {[
                      t('agenda.zone', { zone: zoneName(c.timezone || 'UTC') }),
                      [days, hours].filter(Boolean).join(' · '),
                      tc('slot', { minutes: Number(c.slot_duration) || 30 }),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <span className={styles.calMeta}>
                    {c.agent_name ? tc('agent', { name: c.agent_name }) : tc('noAgent')} ·{' '}
                    {tc('appointments', { count: Number(c.appointment_count ?? 0) })}
                  </span>
                </div>
                <div className={styles.calActions}>
                  <InboxButton variant="icon" icon={Pencil} iconOnly onClick={() => setMode({ kind: 'form', editing: c })}>
                    {tc('edit', { name: c.name })}
                  </InboxButton>
                  {canDelete && (
                    <InboxButton
                      variant="icon"
                      icon={Trash2}
                      iconOnly
                      onClick={() => {
                        setDeleteError(null);
                        setMode({ kind: 'delete', calendar: c });
                      }}
                    >
                      {tc('delete', { name: c.name })}
                    </InboxButton>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </InboxDialog>
  );
}
