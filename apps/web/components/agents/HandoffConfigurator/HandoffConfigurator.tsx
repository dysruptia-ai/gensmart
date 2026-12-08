'use client';

import React, { useCallback, useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, Copy, Plus, X } from 'lucide-react';
import { HANDOFF_BUTTON_TEXT_MAX, HANDOFF_MAX_CONTACTS } from '@gensmart/shared';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { pricingHref } from '@/lib/site-routes';
import InboxButton from '@/components/app/Inbox/InboxButton';
import InboxSwitch from '@/components/app/Inbox/InboxSwitch';
import type { HandoffContactForm, HandoffErrors, HandoffForm } from '@/components/app/AgentEditor/editorFormat';
import form from '@/components/app/AgentEditor/editorForm.module.css';
import styles from './HandoffConfigurator.module.css';

interface HandoffConfiguratorProps {
  value: HandoffForm;
  onChange: (next: HandoffForm) => void;
  errors: HandoffErrors;
  orgPlan: string;
  readOnly?: boolean;
  /**
   * web-53b: mostrar todos los errores de los contactos (después de intentar guardar o continuar). Sin esto,
   * el error de un campo aparece recién al salir de él.
   */
  showErrors?: boolean;
  /** Id del campo de WhatsApp del primer contacto, para poder enfocarlo desde fuera. */
  firstPhoneId?: string;
  /** web-54: con el agente, el enlace a Entrenamiento lo abre en ese agente. */
  agentId?: string;
}

interface CalendarOption {
  id: string;
  name: string;
  timezone: string | null;
  available_days: number[] | null;
  available_hours: { start: string; end: string } | null;
}

const MAX_CALENDARS_PER_CONTACT = 5;

let keyCounter = 0;
function nextKey(): string {
  keyCounter += 1;
  return `new-${keyCounter}`;
}

/**
 * Pasar a una persona (web-50, `Ajustes.dc.html`). Controlado por el editor: se guarda con su botón
 * Guardar y se valida con las mismas reglas que el servidor (`handoffErrors`).
 */
export default function HandoffConfigurator({ value, onChange, errors, orgPlan, readOnly, showErrors, firstPhoneId, agentId }: HandoffConfiguratorProps) {
  const { t, language } = useTranslation();
  const ids = useId();
  const isFreePlan = orgPlan === 'solo';
  const [calendars, setCalendars] = useState<CalendarOption[]>([]);
  const [openCalendars, setOpenCalendars] = useState<string | null>(null);
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const touch = (id: string) => setTouched((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  const shown = (key: string, field: 'name' | 'phone') => showErrors || touched.has(`${key}:${field}`);

  useEffect(() => {
    let alive = true;
    api
      .get<{ calendars: CalendarOption[] }>('/api/calendars')
      .then((res) => {
        if (alive) setCalendars(res.calendars);
      })
      .catch(() => {
        // la persona se puede guardar sin calendario ("Siempre disponible")
      });
    return () => {
      alive = false;
    };
  }, []);

  const describeCalendar = useCallback(
    (cal: CalendarOption): string => {
      const days = [...new Set((cal.available_days ?? []).map(Number))].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
      const label = (d: number) =>
        new Intl.DateTimeFormat(language === 'es' ? 'es' : 'en', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, d)));
      const ranges: string[] = [];
      let i = 0;
      while (i < days.length) {
        let j = i;
        while (j + 1 < days.length && days[j + 1] === days[j]! + 1) j++;
        ranges.push(j > i ? `${label(days[i]!)}-${label(days[j]!)}` : label(days[i]!));
        i = j + 1;
      }
      const hours = cal.available_hours ? `${cal.available_hours.start}-${cal.available_hours.end}` : '';
      return [ranges.join(', '), hours, cal.timezone ? `(${cal.timezone})` : ''].filter(Boolean).join(' ');
    },
    [language]
  );

  const set = (patch: Partial<HandoffForm>) => onChange({ ...value, ...patch });
  const updateContact = (key: string, patch: Partial<HandoffContactForm>) =>
    set({ contacts: value.contacts.map((c) => (c.key === key ? { ...c, ...patch } : c)) });

  function addContact() {
    if (value.contacts.length >= HANDOFF_MAX_CONTACTS) return;
    set({ contacts: [...value.contacts, { key: nextKey(), name: '', phone: '', calendarIds: [] }] });
  }

  function toggleCalendar(contact: HandoffContactForm, calendarId: string) {
    const has = contact.calendarIds.includes(calendarId);
    if (!has && contact.calendarIds.length >= MAX_CALENDARS_PER_CONTACT) return;
    updateContact(contact.key, {
      calendarIds: has ? contact.calendarIds.filter((id) => id !== calendarId) : [...contact.calendarIds, calendarId],
    });
  }

  const calendarName = (id: string) => calendars.find((c) => c.id === id)?.name ?? t('agentEditor.handoff.unknownCalendar');
  const err = (code?: string, values?: Record<string, string | number>) => (code ? t(`agents.editor.handoff.errors.${code}`, values) : undefined);
  const disabled = readOnly || isFreePlan;

  return (
    <section className={form.section} aria-labelledby={`${ids}-title`}>
      <div className={form.sectionText}>
        <h2 id={`${ids}-title`} className={form.sectionTitle}>
          {t('agentEditor.handoff.title')}
        </h2>
        <p className={form.sectionDesc}>{t('agentEditor.handoff.description')}</p>
      </div>

      <div className={form.switchRow}>
        <span>{t('agentEditor.handoff.enable')}</span>
        <InboxSwitch
          checked={value.enabled}
          onChange={(enabled) => set({ enabled })}
          label={t('agentEditor.handoff.enableLabel')}
          disabled={readOnly}
          locked={isFreePlan}
          describedBy={isFreePlan ? `${ids}-plan` : undefined}
        />
      </div>

      {isFreePlan && (
        <p id={`${ids}-plan`} className={styles.planNotice}>
          {t('agents.editor.handoff.freePlanNotice')}{' '}
          <Link href={pricingHref(language)} target="_blank" className={form.link}>
            {t('agents.editor.handoff.viewPlans')}
          </Link>
        </p>
      )}

      <div className={form.field}>
        <div className={form.labelRow}>
          <label className={form.label} htmlFor={`${ids}-btn`}>
            {t('agentEditor.handoff.buttonText')}
          </label>
          <span className={form.help} aria-live="polite">
            {value.buttonText.length}/{HANDOFF_BUTTON_TEXT_MAX}
          </span>
        </div>
        <input
          id={`${ids}-btn`}
          className={`${form.input} ${styles.buttonText}`}
          value={value.buttonText}
          onChange={(e) => set({ buttonText: e.target.value })}
          maxLength={HANDOFF_BUTTON_TEXT_MAX}
          disabled={disabled}
          aria-invalid={!!errors.buttonText}
          aria-describedby={`${ids}-btnh`}
        />
        <span id={`${ids}-btnh`} className={errors.buttonText ? form.error : form.help}>
          {err(errors.buttonText, { max: HANDOFF_BUTTON_TEXT_MAX }) ?? t('agentEditor.handoff.buttonTextHelp', { max: HANDOFF_BUTTON_TEXT_MAX })}
        </span>
      </div>

      <div className={form.field}>
        <div className={form.labelRow}>
          <span className={form.label} id={`${ids}-people`}>
            {t('agentEditor.handoff.people')}
          </span>
          <Link href="/dashboard/calendar" className={`${form.link} ${styles.small}`}>
            {t('agents.editor.handoff.manageCalendars')}
          </Link>
        </div>
        <span className={form.help}>{t('agents.editor.handoff.phoneHelp')}</span>
        {value.contacts.length > 0 && (
          <div className={styles.tableWrap}>
            <table className={styles.table} aria-labelledby={`${ids}-people`}>
              <thead>
                <tr>
                  <th scope="col">{t('agentEditor.handoff.columns.name')}</th>
                  <th scope="col">{t('agentEditor.handoff.columns.whatsapp')}</th>
                  <th scope="col">{t('agentEditor.handoff.columns.availability')}</th>
                  <th scope="col">
                    <span className="gsSr">{t('agentEditor.handoff.columns.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {value.contacts.map((contact) => {
                  const raw = errors.contacts[contact.key];
                  const e = {
                    name: raw?.name && shown(contact.key, 'name') ? raw.name : undefined,
                    phone: raw?.phone && shown(contact.key, 'phone') ? raw.phone : undefined,
                  };
                  const open = openCalendars === contact.key;
                  const label = contact.name.trim() || t('agentEditor.handoff.thisPerson');
                  return (
                    <React.Fragment key={contact.key}>
                      <tr>
                        <td data-label={t('agentEditor.handoff.columns.name')}>
                          <input
                            className={form.input}
                            value={contact.name}
                            onBlur={() => touch(`${contact.key}:name`)}
                            onChange={(ev) => updateContact(contact.key, { name: ev.target.value })}
                            placeholder={t('agents.editor.handoff.contactNamePlaceholder')}
                            aria-label={t('agentEditor.handoff.columns.name')}
                            aria-invalid={!!e.name}
                            maxLength={60}
                            disabled={disabled}
                          />
                          {e.name && <span className={form.error}>{err(e.name)}</span>}
                        </td>
                        <td data-label={t('agentEditor.handoff.columns.whatsapp')}>
                          <input
                            id={firstPhoneId && contact.key === value.contacts[0]?.key ? firstPhoneId : undefined}
                            className={form.input}
                            value={contact.phone}
                            onBlur={() => touch(`${contact.key}:phone`)}
                            onChange={(ev) => updateContact(contact.key, { phone: ev.target.value })}
                            placeholder="573001234567"
                            aria-label={t('agentEditor.handoff.columns.whatsapp')}
                            aria-invalid={!!e.phone}
                            inputMode="tel"
                            disabled={disabled}
                          />
                          {e.phone && <span className={form.error}>{err(e.phone)}</span>}
                        </td>
                        <td data-label={t('agentEditor.handoff.columns.availability')}>
                          <span className={styles.availability}>
                            {contact.calendarIds.length === 0 ? (
                              <span className={form.chip}>{t('agentEditor.handoff.always')}</span>
                            ) : (
                              contact.calendarIds.map((id) => (
                                <span key={id} className={form.chip}>
                                  {calendarName(id)}
                                </span>
                              ))
                            )}
                            {!disabled && (
                              <button
                                type="button"
                                className={styles.iconBtn}
                                aria-expanded={open}
                                aria-controls={`${ids}-cal-${contact.key}`}
                                aria-label={t('agentEditor.handoff.chooseCalendars', { name: label })}
                                onClick={() => setOpenCalendars(open ? null : contact.key)}
                              >
                                <CalendarDays size={15} aria-hidden="true" />
                              </button>
                            )}
                          </span>
                        </td>
                        <td className={styles.actionsCell}>
                          {!disabled && (
                            <button
                              type="button"
                              className={styles.iconBtn}
                              onClick={() => set({ contacts: value.contacts.filter((c) => c.key !== contact.key) })}
                              aria-label={t('agentEditor.handoff.remove', { name: label })}
                            >
                              <X size={15} aria-hidden="true" />
                            </button>
                          )}
                        </td>
                      </tr>
                      {open && (
                        <tr className={styles.calendarsRow}>
                          <td colSpan={4} id={`${ids}-cal-${contact.key}`}>
                            {calendars.length === 0 ? (
                              <p className={form.note}>{t('agents.editor.handoff.noCalendars')}</p>
                            ) : (
                              <fieldset className={styles.calendars}>
                                <legend className={form.help}>{t('agents.editor.handoff.calendarsHelp')}</legend>
                                {calendars.map((cal) => {
                                  const checked = contact.calendarIds.includes(cal.id);
                                  const atMax = !checked && contact.calendarIds.length >= MAX_CALENDARS_PER_CONTACT;
                                  return (
                                    <label key={cal.id} className={styles.calendarOption}>
                                      <input type="checkbox" checked={checked} disabled={atMax} onChange={() => toggleCalendar(contact, cal.id)} />
                                      <span className={styles.calendarName}>{cal.name}</span>
                                      <span className={form.help}>{describeCalendar(cal)}</span>
                                    </label>
                                  );
                                })}
                              </fieldset>
                            )}
                            {value.contacts.length > 1 && contact.calendarIds.length > 0 && (
                              <button
                                type="button"
                                className={styles.linkBtn}
                                onClick={() => set({ contacts: value.contacts.map((c) => ({ ...c, calendarIds: [...contact.calendarIds] })) })}
                              >
                                <Copy size={12} aria-hidden="true" /> {t('agents.editor.handoff.applyToAll')}
                              </button>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {errors.needContact && <span className={form.error}>{err(errors.needContact)}</span>}
        {!disabled && (
          <div className={styles.addRow}>
            <InboxButton icon={Plus} onClick={addContact} disabled={value.contacts.length >= HANDOFF_MAX_CONTACTS}>
              {t('agentEditor.handoff.add')}
            </InboxButton>
            {value.contacts.length >= HANDOFF_MAX_CONTACTS && (
              <span className={form.help}>{t('agents.editor.handoff.contactsMax', { max: HANDOFF_MAX_CONTACTS })}</span>
            )}
          </div>
        )}
      </div>

      <div className={form.row}>
        <div className={form.field}>
          <label className={form.label} htmlFor={`${ids}-cool`}>
            {t('agentEditor.handoff.cooldown')}
          </label>
          <span className={form.inline}>
            <input
              id={`${ids}-cool`}
              className={form.input}
              type="number"
              min={1}
              max={1440}
              value={value.cooldownMinutes}
              onChange={(e) => set({ cooldownMinutes: e.target.value })}
              aria-invalid={!!errors.cooldown}
              aria-describedby={`${ids}-coolh`}
              disabled={disabled}
            />
            <span className={form.suffix}>{t('agentEditor.handoff.minutes')}</span>
          </span>
          <span id={`${ids}-coolh`} className={errors.cooldown ? form.error : form.help}>
            {err(errors.cooldown) ?? t('agents.editor.handoff.cooldownHelp')}
          </span>
        </div>
        <div className={form.field}>
          <label className={form.label} htmlFor={`${ids}-ttl`}>
            {t('agentEditor.handoff.labelTtl')}
          </label>
          <span className={form.inline}>
            <input
              id={`${ids}-ttl`}
              className={form.input}
              type="number"
              min={1}
              max={720}
              value={value.labelTtlHours}
              onChange={(e) => set({ labelTtlHours: e.target.value })}
              aria-invalid={!!errors.labelTtl}
              aria-describedby={`${ids}-ttlh`}
              disabled={disabled}
            />
            <span className={form.suffix}>{t('agentEditor.handoff.hours')}</span>
          </span>
          <span id={`${ids}-ttlh`} className={errors.labelTtl ? form.error : form.help}>
            {err(errors.labelTtl) ?? t('agents.editor.handoff.labelTtlHelp')}
          </span>
        </div>
      </div>

      <p className={form.note}>
        {t('agentEditor.handoff.trainingBefore')}{' '}
        <Link href={agentId ? `/dashboard/training?agentId=${agentId}` : '/dashboard/training'} className={form.link}>
          {t('agentEditor.handoff.trainingLink')}
        </Link>
        {t('agentEditor.handoff.trainingAfter')}
      </p>
    </section>
  );
}
