'use client';

import React, { useId } from 'react';
import Link from 'next/link';
import { CalendarClock, ExternalLink, TriangleAlert } from 'lucide-react';
import {
  APPOINTMENT_REMINDER_OFFSETS_H,
  DEFAULT_PROACTIVE_APPOINTMENTS,
  appointmentsActive,
  type ProactiveAppointmentsConfig,
} from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import AppButton from '@/components/app/AppButton/AppButton';
import InboxSwitch from '@/components/app/Inbox/InboxSwitch';
import { APPOINTMENT_COUNTERS, reminderTemplates, type AppointmentMetrics, type ProactiveTemplate } from './proactiveFormat';
import form from './editorForm.module.css';
import styles from './ProactiveTab.module.css';

const T = 'agentEditor.proactive.appointments';

export interface AppointmentSectionProps {
  agentId: string;
  value: ProactiveAppointmentsConfig | undefined;
  onChange: (value: ProactiveAppointmentsConfig) => void;
  whatsappConnected: boolean;
  /** null = sin cargar o no se pudo. */
  templates: ProactiveTemplate[] | null;
  metrics: AppointmentMetrics | null;
  saving: boolean;
  canSave: boolean;
  onSave: () => void;
}

/** Al menos un momento elegido si el recordatorio está encendido. */
export function appointmentsValid(value: ProactiveAppointmentsConfig | undefined): boolean {
  return !value?.remind || value.remind_offsets_h.length > 0;
}

/** web-104: sección "Citas": recordatorio al cliente y oferta para reagendar si el negocio cancela. */
export default function AppointmentSection({ agentId, value, onChange, whatsappConnected, templates, metrics, saving, canSave, onSave }: AppointmentSectionProps) {
  const { t } = useTranslation();
  const ids = { title: useId(), remind: useId(), when: useId(), template: useId(), offer: useId() };
  const current = value ?? DEFAULT_PROACTIVE_APPOINTMENTS;
  const patch = (p: Partial<ProactiveAppointmentsConfig>) => onChange({ ...current, ...p });
  const usable = reminderTemplates(templates ?? []);
  const lost = current.template_id && templates && !usable.some((x) => x.id === current.template_id);
  const reasonText = (reason: string) => {
    const text = t(`${T}.reasons.${reason}`);
    return text.startsWith('agentEditor.') ? t(`${T}.reasons.other`) : text;
  };
  const reasons = Object.entries(metrics?.skipped.byReason ?? {}).sort((a, b) => b[1] - a[1]);

  return (
    <section className={form.section} aria-labelledby={ids.title}>
      <div className={form.sectionHead}>
        <span className={styles.headIcon} aria-hidden="true">
          <CalendarClock size={18} />
        </span>
        <div className={form.sectionText}>
          <h2 id={ids.title} className={form.sectionTitle}>
            {t(`${T}.title`)}
          </h2>
          <p className={form.sectionDesc}>{t(`${T}.intro`)}</p>
        </div>
      </div>

      <div className={form.switchRow}>
        <span id={ids.remind}>{t(`${T}.remind`)}</span>
        <InboxSwitch
          checked={current.remind}
          label={t(`${T}.remind`)}
          describedBy={ids.remind}
          // Al activar la sección por primera vez, también queda encendida la oferta para reagendar
          onChange={(remind) => patch({ remind, ...(remind && !appointmentsActive({ appointments: value }) ? { offer_reschedule: true } : {}) })}
        />
      </div>

      {current.remind && (
        <>
          <div className={form.field} role="group" aria-labelledby={ids.when}>
            <span className={form.label} id={ids.when}>
              {t(`${T}.when`)}
            </span>
            <div className={styles.modeRow}>
              {APPOINTMENT_REMINDER_OFFSETS_H.map((h) => (
                <label key={h} className={styles.modeOption}>
                  <input
                    type="checkbox"
                    checked={current.remind_offsets_h.includes(h)}
                    onChange={(e) =>
                      patch({ remind_offsets_h: APPOINTMENT_REMINDER_OFFSETS_H.filter((x) => (x === h ? e.target.checked : current.remind_offsets_h.includes(x))) })
                    }
                  />
                  {t(`${T}.hoursBefore`, { count: h })}
                </label>
              ))}
            </div>
            {!appointmentsValid(current) && (
              <span className={styles.cadenceError} role="alert">
                {t(`${T}.pickOne`)}
              </span>
            )}
            <span className={form.help}>{t(`${T}.whenHelp`)}</span>
          </div>

          {whatsappConnected && (
            <div className={form.field}>
              <label className={form.label} htmlFor={ids.template}>
                {t(`${T}.template`)}
              </label>
              <span className={form.help}>{t(`${T}.templateHelp`)}</span>
              {usable.length > 0 && (
                <select id={ids.template} className={form.select} value={lost ? '' : (current.template_id ?? '')} onChange={(e) => patch({ template_id: e.target.value || null })}>
                  <option value="">{t(`${T}.templateNone`)}</option>
                  {usable.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {`${tpl.title || tpl.name} (${tpl.language})`}
                    </option>
                  ))}
                </select>
              )}
              {(!current.template_id || lost) && (
                <p className={styles.warn}>
                  <TriangleAlert size={14} aria-hidden="true" />
                  {t(lost ? `${T}.templateLost` : usable.length ? `${T}.templateMissing` : `${T}.noTemplates`)}
                </p>
              )}
              <div>
                {/* En otra pestaña: aquí puede haber cambios sin guardar */}
                <Link
                  className={styles.secondaryLink}
                  href={`/dashboard/conversations/settings?tab=whatsapp-templates&agent=${encodeURIComponent(agentId)}&suggested=appointment_confirm`}
                  target="_blank"
                  rel="noopener"
                >
                  {t(`${T}.createTemplate`)}
                  <ExternalLink size={13} aria-hidden="true" />
                </Link>
              </div>
            </div>
          )}
        </>
      )}

      <div className={form.field}>
        <div className={form.switchRow}>
          <span id={ids.offer}>{t(`${T}.offer`)}</span>
          <InboxSwitch checked={current.offer_reschedule} label={t(`${T}.offer`)} describedBy={ids.offer} onChange={(offer_reschedule) => patch({ offer_reschedule })} />
        </div>
        <span className={form.help}>{t(`${T}.offerHelp`)}</span>
      </div>

      <div className={styles.saveRow}>
        <AppButton size="sm" fullWidth={false} loading={saving} disabled={!canSave} onClick={onSave}>
          {t('agentEditor.proactive.save')}
        </AppButton>
      </div>

      {metrics && (
        <div className={form.field}>
          <h3 className={form.label}>{t(`${T}.metricsTitle`)}</h3>
          <dl className={styles.metrics}>
            {APPOINTMENT_COUNTERS.map((key) => (
              <div key={key} className={styles.metric}>
                <dt>{t(`${T}.metrics.${key}`)}</dt>
                <dd>{metrics[key]}</dd>
              </div>
            ))}
            <div className={styles.metric}>
              <dt>{t(`${T}.metrics.skipped`)}</dt>
              <dd>{metrics.skipped.total}</dd>
            </div>
          </dl>
          {reasons.length > 0 && (
            <ul className={styles.reasonList} aria-label={t(`${T}.metrics.skipped`)}>
              {reasons.map(([reason, count]) => (
                <li key={reason}>
                  <b>{count}</b> · {reasonText(reason)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
