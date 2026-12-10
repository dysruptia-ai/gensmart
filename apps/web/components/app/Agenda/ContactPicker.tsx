'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { contactChoiceLabel, contactSearchPath, type AppointmentContactChoice } from './agendaFormat';
import f from '../AgentEditor/editorForm.module.css';
import styles from './AppointmentDialog.module.css';

export interface ContactPickerProps {
  value: AppointmentContactChoice | null;
  onChange: (value: AppointmentContactChoice | null) => void;
}

/**
 * web-77: elegir un contacto existente para la cita (buscar por nombre o teléfono, con la búsqueda de
 * Contactos). Es opcional y no crea contactos: si la persona no existe, la cita queda sin contacto.
 * Combobox accesible: flechas para moverse, Enter elige, Escape cierra la lista.
 */
export default function ContactPicker({ value, onChange }: ContactPickerProps) {
  const { t } = useTranslation();
  const ta = (key: string) => t(`agenda.appointment.${key}`);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<{ key: string; items: AppointmentContactChoice[]; error: boolean }>({ key: '', items: [], error: false });

  const path = contactSearchPath(q);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    const id = setTimeout(() => {
      api
        .get<{ contacts: Array<{ id: string; name: string | null; phone: string | null }> }>(path)
        .then((d) =>
          alive && setFound({ key: path, items: (d.contacts ?? []).map((c) => ({ id: c.id, name: c.name, phone: c.phone })), error: false })
        )
        .catch(() => alive && setFound({ key: path, items: [], error: true }));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [path]);
  const ready = !!path && found.key === path;
  const items = ready ? found.items : [];
  const showList = open && !!path;

  function pick(c: AppointmentContactChoice) {
    onChange(c);
    setQ('');
    setOpen(false);
  }

  function onKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape' && showList) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      return;
    }
    if (!items.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
    } else if (e.key === 'Enter' && showList) {
      e.preventDefault();
      const c = items[active];
      if (c) pick(c);
    }
  }

  if (value) {
    return (
      <div className={f.field}>
        <span className={f.label}>{ta('contact')}</span>
        <div className={styles.chosen}>
          <span>{contactChoiceLabel(value)}</span>
          <button
            type="button"
            className={styles.chosenClear}
            aria-label={ta('contactClear')}
            title={ta('contactClear')}
            onClick={() => {
              onChange(null);
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={f.field}>
      <label className={f.label} htmlFor={`${listId}-input`}>
        {ta('contactOptional')}
      </label>
      <div className={styles.picker}>
        <input
          ref={inputRef}
          id={`${listId}-input`}
          className={f.input}
          type="search"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && items[active] ? `${listId}-${items[active]!.id}` : undefined}
          value={q}
          placeholder={ta('contactSearch')}
          autoComplete="off"
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKey}
        />
        {showList && (
          <ul id={listId} role="listbox" className={styles.pickerList} aria-label={ta('contact')}>
            {!ready ? (
              <li className={styles.pickerNote} role="presentation">
                {ta('contactSearching')}
              </li>
            ) : found.error ? (
              <li className={styles.pickerNote} role="presentation">
                {ta('contactSearchFailed')}
              </li>
            ) : items.length === 0 ? (
              <li className={styles.pickerNote} role="presentation">
                {ta('contactNoResults')}
              </li>
            ) : (
              items.map((c, i) => (
                <li
                  key={c.id}
                  id={`${listId}-${c.id}`}
                  role="option"
                  aria-selected={i === active}
                  className={styles.pickerOption}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(c)}
                >
                  {contactChoiceLabel(c)}
                </li>
              ))
            )}
          </ul>
        )}
      </div>
      <span className={f.help}>{ta('contactHint')}</span>
    </div>
  );
}
