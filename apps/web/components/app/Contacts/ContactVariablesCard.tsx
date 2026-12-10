'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { readableValue } from '../Inbox/inboxFormat';
import { humanizeVariableKey, knownVariableField } from './contactsFormat';
import card from './DetailCard.module.css';
import styles from './ContactVariablesCard.module.css';

/** Los datos que capturó el agente (`custom_variables`), sin los vacíos, como producción. */
export default function ContactVariablesCard({ variables }: { variables: Record<string, unknown> }) {
  const { t } = useTranslation();
  const entries = Object.entries(variables ?? {}).filter(([, v]) => v !== null && v !== undefined && v !== '');
  // web-76: etiquetas legibles; las conocidas, traducidas
  const label = (key: string) => {
    const field = knownVariableField(key);
    return field ? t(`contactDetail.variables.fields.${field}`) : humanizeVariableKey(key);
  };
  return (
    <section className={card.card} aria-labelledby="contact-vars-title">
      <div className={card.head}>
        <h2 id="contact-vars-title" className={card.title}>
          {t('contactDetail.variables.title')}
        </h2>
        <span className={card.count}>{entries.length}</span>
      </div>
      {entries.length === 0 ? (
        <p className={card.muted}>{t('contactDetail.variables.empty')}</p>
      ) : (
        <dl className={styles.list}>
          {entries.map(([key, value]) => (
            <div key={key} className={styles.row}>
              <dt className={styles.key} title={key}>{label(key)}</dt>
              <dd className={styles.value}>{readableValue(value)}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
