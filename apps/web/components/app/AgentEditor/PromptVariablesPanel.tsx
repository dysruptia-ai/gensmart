'use client';

import React, { useEffect, useRef } from 'react';
import { Check, Copy, Plus } from 'lucide-react';
import type { ConfigVariableItem, ContactVariableItem } from './promptVariables';
import styles from './PromptVariablesPanel.module.css';

export interface PromptVariablesPanelProps {
  id: string;
  t: (key: string, values?: Record<string, string | number>) => string;
  contact: { items: ContactVariableItem[]; note: string };
  /** null = cargando. */
  config: ConfigVariableItem[] | null;
  /** El Miembro (solo lectura) ve y copia, pero no inserta. */
  readOnly: boolean;
  /** Token recién copiado, para mostrar "Copiada". */
  copied: string | null;
  onInsert: (token: string) => void;
  onCopy: (token: string) => void;
  onClose: () => void;
  onOpenConfiguration: () => void;
}

/** web-77: panel de variables disponibles para el prompt (contacto + Configuración del agente). */
export default function PromptVariablesPanel({
  id,
  t,
  contact,
  config,
  readOnly,
  copied,
  onInsert,
  onCopy,
  onClose,
  onOpenConfiguration,
}: PromptVariablesPanelProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button, a[href]')?.focus();
  }, []);

  function row(token: string, main: React.ReactNode, sub: React.ReactNode) {
    const isCopied = copied === token;
    return (
      <li key={token} className={styles.row}>
        {readOnly ? (
          <span className={styles.item}>
            <code className={styles.token}>{token}</code>
            <span className={styles.desc}>{main}</span>
            {sub && <span className={styles.sub}>{sub}</span>}
          </span>
        ) : (
          <button
            type="button"
            className={`${styles.item} ${styles.insert}`}
            onClick={() => onInsert(token)}
            aria-label={t('agentEditor.prompt.vars.insert', { token })}
          >
            <code className={styles.token}>
              <Plus size={12} aria-hidden="true" />
              {token}
            </code>
            <span className={styles.desc}>{main}</span>
            {sub && <span className={styles.sub}>{sub}</span>}
          </button>
        )}
        <button
          type="button"
          className={styles.copy}
          onClick={() => onCopy(token)}
          aria-label={t('agentEditor.prompt.vars.copy', { token })}
          title={t('agentEditor.prompt.vars.copyShort')}
        >
          {isCopied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        </button>
      </li>
    );
  }

  return (
    <div
      ref={ref}
      id={id}
      className={styles.panel}
      role="dialog"
      aria-label={t('agentEditor.prompt.vars.title')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <h3 className={styles.group}>{t('agentEditor.prompt.vars.contact')}</h3>
      <ul className={styles.list}>
        {contact.items.map((v) =>
          row(v.token, v.description, t('agentEditor.prompt.vars.example', { example: v.example }))
        )}
      </ul>
      <p className={styles.note}>{contact.note}</p>

      <h3 className={styles.group}>{t('agentEditor.prompt.vars.config')}</h3>
      {config === null ? (
        <p className={styles.note}>{t('agentEditor.prompt.vars.loading')}</p>
      ) : config.length === 0 ? (
        <p className={styles.note}>
          {t('agentEditor.prompt.vars.configEmpty')}{' '}
          <button type="button" className={styles.link} onClick={onOpenConfiguration}>
            {t('agentEditor.prompt.vars.configLink')}
          </button>
        </p>
      ) : (
        <ul className={styles.list}>
          {config.map((v) => row(v.token, v.label, v.value || t('agentEditor.prompt.vars.empty')))}
        </ul>
      )}
      <p className={styles.srOnly} role="status" aria-live="polite">
        {copied ? t('agentEditor.prompt.vars.copied', { token: copied }) : ''}
      </p>
    </div>
  );
}
