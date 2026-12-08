'use client';

import React, { useMemo } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import { appointmentTime, dayName, monthTitle, monthWeeks, weekdayNames, type AgendaAppointment } from './agendaFormat';
import styles from './AgendaScreen.module.css';

export interface MonthGridProps {
  year: number;
  month: number;
  byDay: Map<number, AgendaAppointment[]>;
  selectedDay: number | null;
  onSelectDay: (day: number) => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  loading: boolean;
}

/** Hasta 3 citas por día y "+N más", como producción. */
const MAX_VISIBLE = 3;

/**
 * El mes como tabla (lunes primero): encabezados de día y cada día un botón con nombre accesible
 * ("28 de noviembre, 4 citas"). Las horas van en la zona del calendario de cada cita.
 */
export default function MonthGrid({ year, month, byDay, selectedDay, onSelectDay, onPrev, onNext, onToday, loading }: MonthGridProps) {
  const { t, language } = useTranslation();
  const weeks = useMemo(() => monthWeeks(year, month), [year, month]);
  const names = useMemo(() => weekdayNames(language), [language]);
  const title = monthTitle(year, month, language);
  const now = new Date();
  const isThisMonth = now.getFullYear() === year && now.getMonth() === month;

  return (
    <section className={styles.month} aria-labelledby="agenda-month-title">
      <div className={styles.monthHead}>
        <h2 id="agenda-month-title" className={styles.monthTitle} aria-live="polite">
          {title}
        </h2>
        <InboxButton onClick={onToday} disabled={isThisMonth && selectedDay === now.getDate()}>
          {t('agenda.today')}
        </InboxButton>
        <InboxButton variant="icon" icon={ChevronLeft} iconOnly onClick={onPrev}>
          {t('agenda.prevMonth')}
        </InboxButton>
        <InboxButton variant="icon" icon={ChevronRight} iconOnly onClick={onNext}>
          {t('agenda.nextMonth')}
        </InboxButton>
      </div>
      <table
        className={`${styles.grid} ${loading ? styles.stale : ''}`}
        aria-label={t('agenda.monthCaption', { month: title })}
        aria-busy={loading || undefined}
      >
        <thead>
          <tr>
            {names.map((n) => (
              <th key={n.long} scope="col" abbr={n.long}>
                {n.short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, w) => (
            <tr key={w}>
              {week.map((cell, i) => {
                if (!cell.inMonth) {
                  return (
                    <td key={i} className={styles.outside}>
                      <span aria-hidden="true">{cell.day}</span>
                    </td>
                  );
                }
                const list = byDay.get(cell.day) ?? [];
                const isToday = isThisMonth && now.getDate() === cell.day;
                const selected = selectedDay === cell.day;
                return (
                  <td key={i}>
                    <button
                      type="button"
                      className={`${styles.dayBtn} ${selected ? styles.daySelected : ''} ${isToday ? styles.dayToday : ''}`}
                      aria-pressed={selected}
                      aria-current={isToday ? 'date' : undefined}
                      aria-label={t('agenda.dayLabel', { date: dayName(year, month, cell.day, language), count: list.length })}
                      onClick={() => onSelectDay(cell.day)}
                    >
                      <span className={styles.dayNum} aria-hidden="true">
                        {cell.day}
                      </span>
                      {list.length > 0 && (
                        <span className={styles.dayChips} aria-hidden="true">
                          {list.slice(0, MAX_VISIBLE).map((a) => (
                            <span key={a.id} className={`${styles.chip} ${styles[`st_${a.status}`] ?? ''}`}>
                              <span className={styles.chipText}>
                                {appointmentTime(a, language)} {a.title}
                              </span>
                            </span>
                          ))}
                          {list.length > MAX_VISIBLE && (
                            <span className={styles.moreChip}>{t('agenda.more', { count: list.length - MAX_VISIBLE })}</span>
                          )}
                        </span>
                      )}
                      {list.length > 0 && (
                        <span className={styles.dayCount} aria-hidden="true">
                          {list.length}
                        </span>
                      )}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
