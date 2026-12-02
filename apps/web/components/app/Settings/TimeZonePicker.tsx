'use client';

import React, { useId, useMemo, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import TextField from '../TextField/TextField';
import { filterTimeZones, timeZoneOptions } from './settingsFormat';
import styles from './Settings.module.css';

interface Props {
  value: string;
  onChange: (zone: string) => void;
  disabled?: boolean;
  hint?: string;
}

/**
 * Zona horaria con buscador (web-58): todas las de `Intl.supportedValuesOf('timeZone')` como
 * "América/Bogotá · UTC−5". La zona guardada siempre está en la lista, aunque el navegador no la conozca,
 * y la elegida no se pierde al filtrar.
 */
export default function TimeZonePicker({ value, onChange, disabled, hint }: Props) {
  const { t, language } = useTranslation();
  const [search, setSearch] = useState('');
  const selectId = useId();
  const hintId = useId();
  const all = useMemo(() => timeZoneOptions(value, language, new Date()), [value, language]);
  const found = useMemo(() => filterTimeZones(all, search), [all, search]);
  // La elegida no desaparece del select al filtrar (si no, el select mostraría otra)
  const shown = found.some((o) => o.value === value) ? found : [...all.filter((o) => o.value === value), ...found];
  const matches = found.length;

  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={selectId}>
        {t('settings.general.timezone')}
      </label>
      <TextField
        label={t('settings.general.timezoneSearch')}
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        disabled={disabled}
        autoComplete="off"
        help={search ? (matches === 0 ? t('settings.general.timezoneEmpty') : t('settings.general.timezoneCount', { count: matches })) : undefined}
      />
      <select
        id={selectId}
        className={styles.select}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        aria-describedby={hint ? hintId : undefined}
      >
        {shown.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && (
        <p id={hintId} className={styles.small}>
          {hint}
        </p>
      )}
    </div>
  );
}
