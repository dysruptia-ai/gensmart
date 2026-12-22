'use client';

import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import Link from 'next/link';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import { WHATSAPP_TEMPLATE_LIMITS, templateSegments } from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from './InboxButton';
import InboxDialog from './InboxDialog';
import {
  fillTemplate,
  initialValues,
  templateLabel,
  languageChip,
  paramLabel,
  defaultTemplateId,
  pickerTemplates,
  valuesReady,
  type InboxTemplate,
  type PrefillContext,
  type TemplatesResponse,
} from './whatsappTemplates';
import type { TemplateSend } from './useConversationThread';
import styles from './TemplateDialog.module.css';

export interface TemplateDialogProps {
  agentId: string;
  /** web-72: el agente de la conversación, para explicar que cada cuenta de WhatsApp Business tiene sus plantillas. */
  agentName?: string | null;
  prefill: PrefillContext;
  /** El idioma de la conversación: el del contacto si se sabe; si no, el de la organización (web-48b). */
  conversationLanguage: string | null;
  isManager: boolean;
  onClose: () => void;
  /** Devuelve null si salió, o el código del error. */
  onSend: (input: TemplateSend) => Promise<string | null>;
  onSent: () => void;
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; data: TemplatesResponse }
  | { kind: 'permission' }
  | { kind: 'failed' };

const KNOWN_ERRORS = new Set([
  'TEMPLATE_LIMIT',
  'TEMPLATE_NOT_APPROVED',
  'TEMPLATE_UNSUPPORTED',
  'TEMPLATE_WRONG_NUMBER',
  'TEMPLATE_NOT_FOUND',
  'TEMPLATE_PARAMS',
  'WHATSAPP_NOT_CONNECTED',
  'NOT_IN_TAKEOVER',
  'FORBIDDEN',
  'NO_PHONE',
]);

/**
 * "Plantillas de WhatsApp" (web-48): fuera de la ventana de 24 h solo se escribe con una plantilla
 * aprobada por Meta. Las variables se llenan debajo de la opción elegida, prellenadas cuando se puede.
 */
export default function TemplateDialog({ agentId, agentName, prefill, conversationLanguage, isManager, onClose, onSend, onSent }: TemplateDialogProps) {
  const { t } = useTranslation();
  const groupName = useId();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, Record<string, string>>>({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (refresh: boolean) => {
      if (refresh) setRefreshing(true);
      try {
        const data = await api.get<TemplatesResponse>(
          `/api/whatsapp/templates?agentId=${encodeURIComponent(agentId)}${refresh ? '&refresh=1' : ''}`,
        );
        setState({ kind: 'ready', data });
      } catch (err) {
        setState(err instanceof ApiError && err.code === 'TEMPLATES_PERMISSION' ? { kind: 'permission' } : { kind: 'failed' });
      } finally {
        setRefreshing(false);
      }
    },
    [agentId],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const { ready, unsupported } = useMemo(
    () => (state.kind === 'ready' ? pickerTemplates(state.data.templates, conversationLanguage) : { ready: [], unsupported: [] }),
    [state, conversationLanguage],
  );
  // Ninguna elegida por defecto si la primera no está en el idioma de la conversación
  const selected = ready.find((tpl) => tpl.id === (selectedId ?? defaultTemplateId(ready, conversationLanguage))) ?? null;
  const currentValues = selected ? values[selected.id] ?? initialValues(selected, prefill) : {};
  const canSend = !!selected && valuesReady(selected, currentValues) && !sending;

  function setValue(tpl: InboxTemplate, name: string, value: string) {
    setError(null);
    setValues((prev) => ({ ...prev, [tpl.id]: { ...(prev[tpl.id] ?? initialValues(tpl, prefill)), [name]: value } }));
  }

  async function submit() {
    if (!selected || !canSend) return;
    setSending(true);
    setError(null);
    const params: Record<string, string> = {};
    for (const p of selected.params) params[p.name] = currentValues[p.name] ?? '';
    const code = await onSend({
      templateId: selected.id,
      params,
      content: fillTemplate(selected.bodyText, params),
      template: { id: selected.id, name: selected.name, language: selected.language, category: selected.category, params },
    });
    setSending(false);
    if (code === null) {
      onSent();
      onClose();
    } else {
      setError(KNOWN_ERRORS.has(code) ? code : 'UNKNOWN');
    }
  }

  const categoryLabel = (category: string | null) =>
    category === 'UTILITY' || category === 'MARKETING' || category === 'AUTHENTICATION' ? t(`inbox.templates.category.${category}`) : null;

  function body(tpl: InboxTemplate, vals: Record<string, string> | null) {
    return templateSegments(tpl.bodyText).map((seg, i) => {
      if (seg.kind === 'text') return <React.Fragment key={i}>{seg.text}</React.Fragment>;
      const value = vals?.[seg.name] ?? '';
      return value ? (
        <b key={i}>{value}</b>
      ) : (
        <b key={i} className={styles.emptyVar}>{`{{${seg.name}}}`}</b>
      );
    });
  }

  function chips(tpl: InboxTemplate) {
    const cat = categoryLabel(tpl.category);
    return (
      <span className={styles.chips}>
        <span className={styles.chip} title={tpl.language}>
          {languageChip(tpl.language)}
        </span>
        {cat && <span className={styles.chip}>{cat}</span>}
      </span>
    );
  }

  const agent = agentName?.trim() || null;
  const emptyText = agent ? t('inbox.templates.emptyFor', { agent }) : t('inbox.templates.empty');
  let content: React.ReactNode;
  if (state.kind === 'loading') {
    content = (
      <div className={styles.list} aria-busy="true">
        {[0, 1, 2].map((i) => (
          <span key={i} className={styles.skeleton} aria-hidden="true">
            <i className={styles.skLine} />
            <i className={styles.skLineLong} />
          </span>
        ))}
        <span className="gsSr">{t('inbox.templates.loading')}</span>
      </div>
    );
  } else if (state.kind === 'permission') {
    content = (
      <div className={styles.problem} role="alert">
        <TriangleAlert size={15} aria-hidden="true" />
        <span>
          {t('inbox.templates.permission')}{' '}
          <Link href={`/dashboard/agents/${encodeURIComponent(agentId)}?tab=channels`} className={styles.link}>
            {t('inbox.templates.permissionLink')}
          </Link>
        </span>
      </div>
    );
  } else if (state.kind === 'failed') {
    content = (
      <div className={styles.problem} role="alert">
        <TriangleAlert size={15} aria-hidden="true" />
        <span>{t('inbox.templates.loadError')}</span>
        <InboxButton icon={RefreshCw} onClick={() => void load(false)} className={styles.inlineButton}>
          {t('inbox.retry')}
        </InboxButton>
      </div>
    );
  } else if (ready.length === 0 && unsupported.length === 0) {
    content = (
      <div className={styles.empty}>
        <p>{emptyText}</p>
        {isManager && (
          <p className={styles.emptyAdmin}>
            <Link
              href={`/dashboard/conversations/settings?tab=whatsapp-templates&agent=${encodeURIComponent(agentId)}`}
              className={styles.link}
            >
              {agent ? t('inbox.templates.createLinkFor', { agent }) : t('inbox.templates.createLink')}
            </Link>
          </p>
        )}
      </div>
    );
  } else {
    content = (
      <fieldset className={styles.list}>
        <legend className="gsSr">{t('inbox.templates.legend')}</legend>
        {ready.length === 0 && <p className={styles.emptyAdmin}>{emptyText}</p>}
        {ready.map((tpl) => {
          const checked = selected?.id === tpl.id;
          const vals = checked ? currentValues : null;
          return (
            <div key={tpl.id} className={styles.item}>
              <label className={styles.opt}>
                <input
                  type="radio"
                  name={groupName}
                  value={tpl.id}
                  checked={checked}
                  onChange={() => {
                    setSelectedId(tpl.id);
                    setError(null);
                  }}
                />
                <span className={styles.optBody}>
                  <span className={styles.optHead}>
                    <b className={styles.optName}>{templateLabel(tpl)}</b>
                    {chips(tpl)}
                  </span>
                  <span className={styles.optText}>{body(tpl, vals)}</span>
                  {!!tpl.quickReplies?.length && (
                    <span className={styles.optReason}>{t('inbox.waTemplates.withButtons', { buttons: tpl.quickReplies.join(' · ') })}</span>
                  )}
                </span>
              </label>
              {checked && tpl.params.length > 0 && (
                <div className={styles.fields}>
                  {tpl.params.map((p) => {
                    const id = `${groupName}-${tpl.id}-${p.name}`;
                    return (
                      <label key={p.name} className={styles.field} htmlFor={id}>
                        <span className={styles.fieldLabel}>{paramLabel(p.name, tpl.parameterFormat, t)}</span>
                        <input
                          id={id}
                          type="text"
                          className={styles.input}
                          value={currentValues[p.name] ?? ''}
                          placeholder={p.example || undefined}
                          maxLength={WHATSAPP_TEMPLATE_LIMITS.paramMaxChars}
                          onChange={(e) => setValue(tpl, p.name, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void submit();
                            }
                          }}
                        />
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        {unsupported.map((tpl) => (
          <label key={tpl.id} className={`${styles.opt} ${styles.optDisabled}`}>
            <input type="radio" name={groupName} value={tpl.id} disabled aria-describedby={`${groupName}-${tpl.id}-reason`} />
            <span className={styles.optBody}>
              <span className={styles.optHead}>
                <b className={styles.optName}>{templateLabel(tpl)}</b>
                {chips(tpl)}
              </span>
              <span className={styles.optText}>{body(tpl, null)}</span>
              <span id={`${groupName}-${tpl.id}-reason`} className={styles.optReason}>{t(`inbox.templates.unsupported.${tpl.unsupportedReason ?? 'other'}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
    );
  }

  return (
    <InboxDialog
      title={t('inbox.templates.title')}
      onClose={onClose}
      wide
      footer={
        <>
          {error && (
            <p className={styles.sendError} role="alert">
              {t(`inbox.templates.errors.${error}`)}
            </p>
          )}
          <InboxButton onClick={onClose}>{t('inbox.templates.cancel')}</InboxButton>
          <InboxButton variant="primary" onClick={() => void submit()} disabled={!canSend} loading={sending}>
            {t('inbox.templates.send')}
          </InboxButton>
        </>
      }
    >
      <p className={styles.lead}>{t('inbox.templates.lead')}</p>
      <p className={styles.cost}>{t('inbox.templates.cost')}</p>
      {state.kind === 'ready' && state.data.stale && (
        <div className={styles.stale} role="status">
          <span>{t('inbox.templates.stale')}</span>
          <button type="button" className={styles.staleRetry} onClick={() => void load(true)} disabled={refreshing}>
            {t('inbox.retry')}
          </button>
        </div>
      )}
      {content}
    </InboxDialog>
  );
}
