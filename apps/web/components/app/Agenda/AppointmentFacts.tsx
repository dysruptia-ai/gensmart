'use client';

import React from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { zoneName } from '@/lib/org-time';
import {
  appointmentContactHref,
  appointmentContactLabel,
  appointmentDay,
  appointmentTime,
  dayTitle,
  durationMinutes,
  type AgendaAppointment,
} from './agendaFormat';
import AppointmentMarks from './AppointmentMarks';
import styles from './AppointmentDialog.module.css';

export interface AppointmentFactsProps {
  appointment: AgendaAppointment;
}

/** Lo que no se edita de una cita: cuándo, el servicio (web-105), el calendario, para quién es y qué agente. */
export default function AppointmentFacts({ appointment }: AppointmentFactsProps) {
  const { t, language } = useTranslation();
  const ta = (key: string) => t(`agenda.appointment.${key}`);
  const d = appointmentDay(appointment);
  const when = `${dayTitle(d.year, d.month, d.day, language)} · ${appointmentTime(appointment, language)} · ${t('agenda.day.minutes', {
    count: durationMinutes(appointment),
  })} · ${t('agenda.zone', { zone: zoneName(appointment.calendar_timezone || 'UTC') })}`;

  return (
    <dl className={styles.facts}>
      <div>
        <dt>{ta('when')}</dt>
        <dd>
          {when}
          <AppointmentMarks appointment={appointment} />
        </dd>
      </div>
      {appointment.service && (
        <div>
          <dt>{ta('service')}</dt>
          <dd>{appointment.service}</dd>
        </div>
      )}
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
  );
}
