'use client';

import React from 'react';
import Link from 'next/link';
import { CalendarDays, Plus, UserRound } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { zoneName } from '@/lib/org-time';
import InboxButton from '../Inbox/InboxButton';
import AppointmentMarks from './AppointmentMarks';
import { appointmentContactHref, appointmentContactLabel, appointmentTime, dayTitle, durationMinutes, zonesOf, type AgendaAppointment } from './agendaFormat';
import styles from './AgendaScreen.module.css';

export interface DayPanelProps {
  year: number;
  month: number;
  day: number | null;
  appointments: AgendaAppointment[];
  canBook: boolean;
  onNew: () => void;
  onOpen: (a: AgendaAppointment) => void;
}

/**
 * Las citas del día elegido (como producción: hora, duración, título, contacto, calendario y estado),
 * con la zona visible. Si las citas del día son de calendarios con zonas distintas, cada una lleva la suya.
 */
export default function DayPanel({ year, month, day, appointments, canBook, onNew, onOpen }: DayPanelProps) {
  const { t, language } = useTranslation();

  if (day === null) {
    return (
      <aside className={styles.panel} aria-label={t('agenda.day.pick')}>
        <div className={styles.panelEmpty}>
          <CalendarDays size={26} aria-hidden="true" />
          <p>{t('agenda.day.pick')}</p>
        </div>
      </aside>
    );
  }

  const zones = zonesOf(appointments);
  const mixed = zones.length > 1;
  const title = dayTitle(year, month, day, language);

  return (
    <aside className={styles.panel} aria-labelledby="agenda-day-title">
      <div className={styles.panelHead}>
        <div className={styles.panelHeadText}>
          <h2 id="agenda-day-title" className={styles.panelTitle}>
            {title}
          </h2>
          <p className={styles.panelSub}>
            {t('agenda.day.count', { count: appointments.length })}
            {zones.length === 1 && <> · {t('agenda.zone', { zone: zones[0]! })}</>}
          </p>
        </div>
        <InboxButton variant="primary" icon={Plus} onClick={onNew} disabled={!canBook} compactLabel>
          {t('agenda.newAppointment')}
        </InboxButton>
      </div>
      {appointments.length === 0 ? (
        <div className={styles.panelEmpty}>
          <CalendarDays size={26} aria-hidden="true" />
          <p>{t('agenda.day.none')}</p>
        </div>
      ) : (
        <ul className={styles.dayList}>
          {appointments.map((a) => {
            // web-77: para quién es (con enlace a su ficha) y qué agente
            const who = appointmentContactLabel(a);
            const href = appointmentContactHref(a);
            return (
              <li key={a.id} className={styles.dayItem}>
                <button type="button" className={styles.apptRow} onClick={() => onOpen(a)}>
                  <span className={styles.apptTime}>
                    <b>{appointmentTime(a, language)}</b>
                    <span>{t('agenda.day.minutes', { count: durationMinutes(a) })}</span>
                    {mixed && <span className={styles.apptZone}>{t('agenda.zone', { zone: zoneName(a.calendar_timezone || 'UTC') })}</span>}
                  </span>
                  <span className={`${styles.apptBar} ${styles[`bar_${a.status}`] ?? ''}`} aria-hidden="true" />
                  <span className={styles.apptInfo}>
                    <b className={styles.apptTitle}>{a.title}</b>
                    <span className={styles.apptMeta}>{[who ?? t('agenda.appointment.noContact'), a.agent_name, a.calendar_name].filter(Boolean).join(' · ')}</span>
                    <AppointmentMarks appointment={a} />
                  </span>
                  <span className={`${styles.status} ${styles[`status_${a.status}`] ?? ''}`}>
                    {t(`agenda.status.${a.status}`)}
                  </span>
                </button>
                {href && who && (
                  <Link
                    href={href}
                    className={styles.apptContactLink}
                    aria-label={t('agenda.appointment.viewContactOf', { name: who })}
                    title={t('agenda.appointment.viewContactOf', { name: who })}
                  >
                    <UserRound size={16} aria-hidden="true" />
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className={styles.panelHint}>{t('agenda.day.hint')}</p>
    </aside>
  );
}
