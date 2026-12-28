'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, Eye, FileText, RotateCcw, X } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import AgentStepsBlock from '../Inbox/AgentStepsBlock';
import { capturedInTest } from './editorFormat';
import { MESSAGE_LINK_REL } from '@/lib/linkify';
import MessageText from '@/components/app/MessageText/MessageText';
import styles from './TestChat.module.css';

interface PreviewMedia {
  type: string;
  url: string;
  caption?: string;
  valid: boolean;
  error?: string;
}

interface PreviewMeta {
  tokensUsed?: number;
  latencyMs?: number;
  toolsCalled?: string[];
  capturedVariables?: Record<string, string>;
  previewMedia?: PreviewMedia[];
  /** web-78: mensajes con botón que el agente habría mandado ("Botón con enlace"). */
  previewLinkButtons?: Array<{ url: string; text: string; body: string }>;
  model?: string;
}

interface PreviewMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  error?: boolean;
  metadata?: PreviewMeta;
}

export interface TestChatProps {
  agentId: string;
  /** Las instrucciones que se están editando (aunque no estén guardadas). */
  systemPrompt: string;
  /** web-50b: el resto del formulario sin guardar (modelo, creatividad, tokens, memoria y datos). */
  draft: Record<string, unknown>;
  /** Panel fijo (escritorio) u hoja (tableta y teléfono). */
  mode: 'docked' | 'sheet';
  /** Sin `onClose` no hay botón de cerrar (web-53: el chat dentro del asistente). */
  onClose?: () => void;
  /** Para devolver el foco al cerrar la hoja. */
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

let seq = 0;

/**
 * Chat de prueba del editor (web-50). Misma lógica que el modal de antes: los envíos no bloquean el
 * campo (contador de respuestas pendientes), el texto previo a las herramientas llega primero, los
 * medios con sus errores, y el modelo, la latencia y los tokens bajo cada respuesta.
 */
export default function TestChat({ agentId, systemPrompt, draft, mode, onClose, inputRef }: TestChatProps) {
  const { t } = useTranslation();
  const [messages, setMessages] = useState<PreviewMessage[]>([]);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(0);
  const ownInputRef = useRef<HTMLInputElement>(null);
  const fieldRef = inputRef ?? ownInputRef;
  const listRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef(systemPrompt);
  promptRef.current = systemPrompt;
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, pending]);

  function send() {
    const msg = input.trim();
    if (!msg) return;
    setMessages((prev) => [...prev, { id: ++seq, role: 'user', content: msg }]);
    setInput('');
    fieldRef.current?.focus();
    setPending((n) => n + 1);
    api
      .post<{ message: string; intermediateMessages?: string[]; metadata?: PreviewMeta }>(`/api/agents/${agentId}/preview`, {
        ...draftRef.current,
        message: msg,
        systemPrompt: promptRef.current,
      })
      .then((data) => {
        setMessages((prev) => [
          ...prev,
          // Lo que el agente escribió antes de usar sus herramientas llega primero, como en WhatsApp
          ...(data.intermediateMessages ?? []).map((text) => ({ id: ++seq, role: 'assistant' as const, content: text })),
          { id: ++seq, role: 'assistant', content: data.message, metadata: data.metadata },
        ]);
      })
      .catch((err: unknown) => {
        const text = err instanceof ApiError ? err.message : t('agentEditor.test.error');
        setMessages((prev) => [...prev, { id: ++seq, role: 'assistant', content: text, error: true }]);
      })
      .finally(() => setPending((n) => n - 1));
  }

  async function reset() {
    setMessages([]);
    try {
      await api.post(`/api/agents/${agentId}/preview/reset`);
    } catch {
      // la próxima prueba sigue funcionando; solo no se limpió la memoria del servidor
    }
    fieldRef.current?.focus();
  }

  const captured = capturedInTest(messages);

  return (
    <div className={styles.chat}>
      <div className={styles.head}>
        <h2 className={styles.title}>{t('agentEditor.test.title')}</h2>
        <button type="button" className={styles.reset} onClick={() => void reset()} disabled={messages.length === 0}>
          <RotateCcw size={14} aria-hidden="true" />
          {t('agentEditor.test.reset')}
        </button>
        {onClose && (
          <button type="button" className={styles.close} onClick={onClose} aria-label={t('agentEditor.test.close')}>
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      <p className={styles.note}>{t('agentEditor.test.note')}</p>

      <div ref={listRef} className={styles.list} aria-live="polite" aria-relevant="additions">
        {messages.length === 0 && <p className={styles.empty}>{t('agentEditor.test.empty')}</p>}
        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className={styles.out}>
              {/* web-79: los enlaces se abren con un clic, como en la bandeja (web-78) */}
              <MessageText text={m.content} linkClassName={styles.textLink} />
            </div>
          ) : (
            <div key={m.id} className={styles.inGroup}>
              {m.metadata?.toolsCalled && m.metadata.toolsCalled.length > 0 && (
                <div className={styles.steps}>
                  <AgentStepsBlock toolsCalled={m.metadata.toolsCalled} />
                </div>
              )}
              {m.metadata?.previewLinkButtons?.map((lb, idx) => (
                <div key={`lb-${idx}`} className={styles.in}>
                  <MessageText text={lb.body} linkClassName={styles.textLink} />
                  <a href={lb.url} target="_blank" rel={MESSAGE_LINK_REL} className={styles.linkButton}>
                    {lb.text}
                  </a>
                </div>
              ))}
              <div className={m.error ? `${styles.in} ${styles.inError}` : styles.in}>
                {m.error && <AlertCircle size={14} aria-hidden="true" className={styles.errIcon} />}
                {m.error ? m.content : <MessageText text={m.content} linkClassName={styles.textLink} />}
              </div>
              {m.metadata?.previewMedia?.map((media, idx) => (
                <div key={idx} className={styles.media}>
                  <span className={styles.mediaBadge}>
                    <Eye size={11} aria-hidden="true" />
                    {t('agentEditor.test.mediaPreview')}
                  </span>
                  {media.valid && media.type === 'image' ? (
                    // eslint-disable-next-line @next/next/no-img-element -- imagen de la prueba, URL externa
                    <img
                      src={media.url}
                      alt={media.caption ?? t('agentEditor.test.imageAlt')}
                      className={styles.mediaImage}
                      onError={(e) => {
                        (e.target as HTMLImageElement).hidden = true;
                      }}
                    />
                  ) : media.valid ? (
                    <span className={styles.mediaInfo}>
                      <FileText size={14} aria-hidden="true" />
                      <span>{media.type === 'video' ? t('agentEditor.test.video', { url: media.url }) : media.url}</span>
                    </span>
                  ) : (
                    <span className={styles.mediaError}>
                      <AlertCircle size={13} aria-hidden="true" />
                      <span>{media.error ?? t('agentEditor.test.mediaFailed')}</span>
                    </span>
                  )}
                  {media.caption && <p className={styles.mediaCaption}>{media.caption}</p>}
                </div>
              ))}
              {m.metadata && (m.metadata.latencyMs || m.metadata.tokensUsed || m.metadata.model) && (
                <span className={styles.meta}>
                  {[
                    m.metadata.latencyMs ? `${(m.metadata.latencyMs / 1000).toFixed(1)} s` : '',
                    m.metadata.tokensUsed ? t('agentEditor.test.tokens', { count: m.metadata.tokensUsed }) : '',
                    m.metadata.model ?? '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
            </div>
          )
        )}
        {pending > 0 && (
          <div className={styles.typing} role="status">
            <span className={styles.dot} />
            <span className={styles.dot} />
            <span className={styles.dot} />
            <span className="gsSr">{t('agentEditor.test.typing')}</span>
          </div>
        )}
        {captured.length > 0 && (
          <div className={styles.captured}>
            <span className={styles.capturedTitle}>{t('agentEditor.test.captured')}</span>
            <span className={styles.capturedChips}>
              {captured.map(([k, v]) => (
                <span key={k} className={styles.capturedChip}>
                  {k}: {v}
                </span>
              ))}
            </span>
          </div>
        )}
      </div>

      <form
        className={styles.compose}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <label className={styles.field}>
          <span className="gsSr">{t('agentEditor.test.placeholder')}</span>
          <input
            ref={fieldRef}
            className={styles.input}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('agentEditor.test.placeholder')}
            autoComplete="off"
          />
        </label>
        <button type="submit" className={styles.send} aria-label={t('agentEditor.test.send')} disabled={!input.trim()}>
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </form>
      {mode === 'sheet' && <span className="gsSr">{t('agentEditor.test.escHint')}</span>}
    </div>
  );
}
