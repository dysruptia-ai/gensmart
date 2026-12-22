'use client';

import React from 'react';
import { BellRing, CircleCheck } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { appointmentMarks, type AgendaAppointment } from './agendaFormat';
import styles from './AgendaScreen.module.css';

/** web-104: "Confirmada por el cliente" y "Recordatorio enviado". Nada si la cita no tiene ninguna. */
export default function AppointmentMarks({ appointment }: { appointment: AgendaAppointment }) {
  const { t } = useTranslation();
  const marks = appointmentMarks(appointment);
  if (!marks.length) return null;
  return (
    <span className={styles.marks}>
      {marks.map((m) => (
        <span key={m} className={`${styles.mark} ${m === 'confirmed' ? styles.markOk : ''}`}>
          {m === 'confirmed' ? <CircleCheck size={12} aria-hidden="true" /> : <BellRing size={12} aria-hidden="true" />}
          {t(`agenda.marks.${m}`)}
        </span>
      ))}
    </span>
  );
}
