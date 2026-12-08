'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarCog,
  CalendarPlus,
  ChevronDown,
  Download,
  FileSpreadsheet,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { getNavItem } from '@/lib/app-nav';
import PageHeader from '../PageHeader/PageHeader';
import ChipSelect from '../ChipSelect/ChipSelect';
import ActionMenu from '../ActionMenu/ActionMenu';
import Notice from '../Notice/Notice';
import InboxButton from '../Inbox/InboxButton';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import type { CalendarRecord } from '../Calendars/calendarForm';
import MonthGrid from './MonthGrid';
import DayPanel from './DayPanel';
import AppointmentDialog from './AppointmentDialog';
import CalendarsPanel from './CalendarsPanel';
import {
  APPOINTMENT_STATUSES,
  appointmentsPath,
  defaultDay,
  exportPath,
  groupByDay,
  isoDate,
  monthTitle,
  type AgendaAppointment,
  type AgendaFilters,
  type AppointmentStatus,
} from './agendaFormat';
import styles from './AgendaScreen.module.css';
import buttonStyles from '../Inbox/InboxButton.module.css';

interface Loaded<T> {
  key: string;
  data: T | null;
  error: boolean;
}

/**
 * Agenda (web-56): lo de producción (mes con lunes primero, hasta 3 citas por día, filtros por calendario
 * y estado, panel del día, nueva cita con horarios libres, editar y cancelar; horas en la zona de cada
 * calendario) + Hoy, la leyenda de estados, la zona visible, Exportar mes (CSV e .ics desde la API) y
 * Calendarios (crear, editar y borrar sin ir al editor del agente).
 */
export default function AgendaScreen() {
  const { t, language } = useTranslation();
  const nav = getNavItem('calendar');
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [selectedDay, setSelectedDay] = useState<number | null>(now.getDate());
  const [filters, setFilters] = useState<AgendaFilters>({ calendarId: null, status: null });

  const [calAttempt, setCalAttempt] = useState(0);
  const [cals, setCals] = useState<Loaded<CalendarRecord[]>>({ key: '', data: null, error: false });
  const [apptAttempt, setApptAttempt] = useState(0);
  const [appts, setAppts] = useState<Loaded<AgendaAppointment[]>>({
    key: '',
    data: null,
    error: false,
  });

  const [dialog, setDialog] = useState<{
    appointment: AgendaAppointment | null;
    date: string;
  } | null>(null);
  const [panel, setPanel] = useState<null | 'list' | 'create'>(null);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);
  const notify = useCallback((text: string) => setToast({ id: Date.now(), text }), []);

  // Calendarios
  const calKey = String(calAttempt);
  useEffect(() => {
    let alive = true;
    api
      .get<{ calendars: CalendarRecord[] }>('/api/calendars')
      .then((d) => alive && setCals({ key: calKey, data: d.calendars ?? [], error: false }))
      .catch(() => alive && setCals((c) => ({ key: calKey, data: c.data, error: true })));
    return () => {
      alive = false;
    };
  }, [calKey]);
  const calendars = cals.data;
  // Un calendario borrado deja de filtrar
  useEffect(() => {
    if (calendars && filters.calendarId && !calendars.some((c) => c.id === filters.calendarId)) {
      setFilters((f) => ({ ...f, calendarId: null }));
    }
  }, [calendars, filters.calendarId]);

  // Citas del mes (con un día de margen) y sus filtros
  const apptPath = appointmentsPath(year, month, filters);
  const apptKey = `${apptPath}#${apptAttempt}`;
  useEffect(() => {
    let alive = true;
    api
      .get<{ appointments: AgendaAppointment[] }>(apptPath)
      .then((d) => alive && setAppts({ key: apptKey, data: d.appointments ?? [], error: false }))
      .catch(() => alive && setAppts((a) => ({ key: apptKey, data: a.data, error: true })));
    return () => {
      alive = false;
    };
  }, [apptPath, apptKey]);
  const apptLoading = appts.key !== apptKey;

  const reloadAll = useCallback(() => {
    setCalAttempt((n) => n + 1);
    setApptAttempt((n) => n + 1);
  }, []);

  const byDay = useMemo(() => groupByDay(appts.data ?? [], year, month), [appts.data, year, month]);
  const dayList = selectedDay ? (byDay.get(selectedDay) ?? []) : [];

  const goMonth = (delta: number) => {
    const d = new Date(year, month + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
    setSelectedDay(defaultDay(d.getFullYear(), d.getMonth()));
  };
  const goToday = () => {
    const d = new Date();
    setYear(d.getFullYear());
    setMonth(d.getMonth());
    setSelectedDay(d.getDate());
  };

  async function exportMonth(format: 'csv' | 'ics') {
    setExporting(true);
    try {
      const { blob, filename } = await api.download(
        exportPath(format, year, month, filters, language)
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename ?? `agenda.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      notify(t('agenda.export.failed'));
    } finally {
      setExporting(false);
    }
  }

  const hasCalendars = !!calendars && calendars.length > 0;
  const title = monthTitle(year, month, language);
  const openNew = (date?: string) =>
    setDialog({
      appointment: null,
      date:
        date ??
        (selectedDay
          ? isoDate(year, month, selectedDay)
          : isoDate(now.getFullYear(), now.getMonth(), now.getDate())),
    });

  const actions = (
    <>
      <InboxButton icon={CalendarCog} onClick={() => setPanel('list')} compactLabel>
        {t('agenda.calendarsButton')}
      </InboxButton>
      {hasCalendars && (
        <ActionMenu
          label={t('agenda.export.button')}
          heading={t('agenda.export.heading', { month: title })}
          note={t('agenda.export.note')}
          triggerClassName={`${buttonStyles.btn} ${buttonStyles.ghost} ${styles.exportTrigger}`}
          trigger={
            <>
              <Download size={15} aria-hidden="true" />
              <span className={styles.exportLabel}>
                {exporting ? '…' : t('agenda.export.button')}
              </span>
              <ChevronDown size={14} aria-hidden="true" />
            </>
          }
          items={[
            {
              key: 'csv',
              icon: FileSpreadsheet,
              label: t('agenda.export.csv'),
              description: t('agenda.export.csvHint'),
              disabled: exporting,
              onSelect: () => void exportMonth('csv'),
            },
            {
              key: 'ics',
              icon: CalendarPlus,
              label: t('agenda.export.ics'),
              description: t('agenda.export.icsHint'),
              disabled: exporting,
              onSelect: () => void exportMonth('ics'),
            },
          ]}
        />
      )}
      <InboxButton
        variant="primary"
        icon={Plus}
        onClick={() => openNew()}
        disabled={!hasCalendars}
        compactLabel
      >
        {t('agenda.newAppointment')}
      </InboxButton>
    </>
  );

  let body: React.ReactNode;
  if (cals.error && !calendars) {
    body = (
      <div className={styles.state} role="alert">
        <p>{t('agenda.loadError')}</p>
        <InboxButton icon={RotateCcw} onClick={reloadAll}>
          {t('today.retry')}
        </InboxButton>
      </div>
    );
  } else if (!calendars) {
    body = <div className={`${styles.layout} ${styles.skeleton}`} aria-hidden="true" />;
  } else if (calendars.length === 0) {
    body = (
      <div className={styles.state}>
        <CalendarCog size={28} aria-hidden="true" />
        <h2 className={styles.stateTitle}>{t('agenda.noCalendars.title')}</h2>
        <p>{t('agenda.noCalendars.text')}</p>
        <InboxButton variant="primary" icon={Plus} onClick={() => setPanel('create')}>
          {t('agenda.noCalendars.button')}
        </InboxButton>
      </div>
    );
  } else {
    body = (
      <>
        <div className={styles.toolbar}>
          <div className={styles.chips}>
            <ChipSelect
              label={t('agenda.filters.calendar')}
              allLabel={t('agenda.filters.all')}
              value={filters.calendarId}
              options={calendars.map((c) => ({ value: c.id, label: c.name }))}
              onChange={(v) => setFilters((f) => ({ ...f, calendarId: v }))}
            />
            <ChipSelect
              label={t('agenda.filters.status')}
              allLabel={t('agenda.filters.all')}
              value={filters.status}
              options={APPOINTMENT_STATUSES.map((s) => ({
                value: s,
                label: t(`agenda.status.${s}`),
              }))}
              onChange={(v) => setFilters((f) => ({ ...f, status: v as AppointmentStatus | null }))}
            />
          </div>
          <ul className={styles.legend} aria-label={t('agenda.legend')}>
            {APPOINTMENT_STATUSES.map((s) => (
              <li key={s}>
                <span className={`${styles.swatch} ${styles[`sw_${s}`]}`} aria-hidden="true" />
                {t(`agenda.status.${s}`)}
              </li>
            ))}
          </ul>
        </div>
        {appts.error && (
          <Notice
            kind="error"
            action={
              <InboxButton icon={RotateCcw} onClick={() => setApptAttempt((n) => n + 1)}>
                {t('today.retry')}
              </InboxButton>
            }
          >
            {t('agenda.loadError')}
          </Notice>
        )}
        <div className={styles.layout}>
          <MonthGrid
            year={year}
            month={month}
            byDay={byDay}
            selectedDay={selectedDay}
            onSelectDay={setSelectedDay}
            onPrev={() => goMonth(-1)}
            onNext={() => goMonth(1)}
            onToday={goToday}
            loading={apptLoading}
          />
          <DayPanel
            year={year}
            month={month}
            day={selectedDay}
            appointments={dayList}
            canBook={hasCalendars}
            onNew={() => openNew(selectedDay ? isoDate(year, month, selectedDay) : undefined)}
            onOpen={(a) => setDialog({ appointment: a, date: '' })}
          />
        </div>
      </>
    );
  }

  return (
    <div className={styles.screen}>
      <PageHeader title={t(nav.labelKey)} subtitle={t(nav.subtitleKey)} actions={actions} />
      <div className={styles.content}>{body}</div>

      {dialog && calendars && (
        <AppointmentDialog
          appointment={dialog.appointment}
          defaultDate={dialog.date}
          calendars={calendars}
          onClose={() => setDialog(null)}
          onSaved={(message) => {
            setDialog(null);
            notify(message);
            reloadAll();
          }}
        />
      )}
      {panel && (
        <CalendarsPanel
          calendars={calendars}
          error={cals.error}
          onRetry={() => setCalAttempt((n) => n + 1)}
          onChanged={reloadAll}
          notify={notify}
          onClose={() => setPanel(null)}
          startCreating={panel === 'create'}
        />
      )}
      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
