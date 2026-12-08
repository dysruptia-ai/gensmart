'use client';

import React, { useEffect, useId, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import card from './DetailCard.module.css';
import styles from './ContactNotesCard.module.css';

export interface ContactNotesCardProps {
  notes: string | null;
  onSave: (notes: string) => Promise<boolean>;
}

/** Notas del equipo (un solo texto, como producción). El agente no las lee. */
export default function ContactNotesCard({ notes, onSave }: ContactNotesCardProps) {
  const { t } = useTranslation();
  const id = useId();
  const [value, setValue] = useState(notes ?? '');
  const [saving, setSaving] = useState(false);

  // Si llegan notas nuevas (otra pestaña, tiempo real) y no hay cambios sin guardar, se toman
  const [base, setBase] = useState(notes ?? '');
  useEffect(() => {
    setValue((v) => (v === base ? notes ?? '' : v));
    setBase(notes ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando cambian las notas guardadas
  }, [notes]);

  const dirty = value !== (notes ?? '');
  return (
    <section className={card.card} aria-labelledby={`${id}-title`}>
      <div className={card.head}>
        <h2 id={`${id}-title`} className={card.title}>
          {t('contactDetail.notes.title')}
        </h2>
      </div>
      <label className={styles.field}>
        <span className="gsSr">{t('contactDetail.notes.label')}</span>
        <textarea
          className={styles.textarea}
          rows={3}
          value={value}
          placeholder={t('contactDetail.notes.placeholder')}
          aria-describedby={`${id}-help`}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <div className={styles.foot}>
        <span id={`${id}-help`} className={styles.help}>
          {t('contactDetail.notes.help')}
        </span>
        <InboxButton
          variant="primary"
          loading={saving}
          disabled={!dirty}
          onClick={async () => {
            setSaving(true);
            try {
              await onSave(value);
            } finally {
              setSaving(false);
            }
          }}
        >
          {t('contactDetail.notes.save')}
        </InboxButton>
      </div>
    </section>
  );
}
