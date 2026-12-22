'use client';

import React, { useId, useMemo, useRef, useState } from 'react';
import { Plus, Send, X } from 'lucide-react';
import {
  TEMPLATE_INSERT_VARIABLES,
  WHATSAPP_TEMPLATE_LANGUAGES,
  WHATSAPP_TEMPLATE_LIMITS,
  suggestedLanguage,
  templateParamNames,
  templateSegments,
} from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from './InboxButton';
import InboxDialog from './InboxDialog';
import TemplateButtons from './TemplateButtons';
import {
  TEMPLATE_TITLE_MAX,
  baseLanguage,
  draftTemplateName,
  editorErrors,
  editorName,
  exampleFor,
  insertAtCursor,
  languageName,
  normalizeVariableName,
  numberLabel,
  type EditorDraft,
  type EditorField,
  type EditorMessage,
  type InboxTemplate,
  type TemplateNumber,
} from './whatsappTemplates';
import styles from './WhatsAppTemplates.module.css';

export interface TemplateEditorProps {
  number: TemplateNumber;
  /** El borrador inicial (vacío, una sugerida o la rechazada que se corrige). */
  initial: EditorDraft;
  /** Al corregir una rechazada: la plantilla (el nombre y el idioma quedan fijos). */
  editing?: InboxTemplate | null;
  myName: string | null;
  orgName: string | null;
  onClose: () => void;
  onSaved: (template: InboxTemplate) => void;
}

/** Un borrador vacío en el idioma de la organización, Utilidad por defecto. */
export function emptyDraft(orgLanguage: string | null | undefined): EditorDraft {
  const lang = baseLanguage(orgLanguage);
  const language = (WHATSAPP_TEMPLATE_LANGUAGES as readonly string[]).includes(lang) ? lang : 'es';
  return { title: '', language, category: 'UTILITY', body: '', footer: '', examples: {} };
}

/** Los campos que la persona ya dejó (`ex:<variable>` para los ejemplos). */
type Touched = Record<string, boolean>;

/**
 * "Nueva plantilla de WhatsApp" (web-48c, mockup Nueva): título, idioma, categoría, texto con variables,
 * ejemplos para Meta y pie, con la vista previa a la derecha. También corrige una rechazada (PATCH).
 */
export default function TemplateEditor({ number, initial, editing, myName, orgName, onClose, onSaved }: TemplateEditorProps) {
  const { t, language } = useTranslation();
  const uid = useId();
  const [draft, setDraft] = useState<EditorDraft>(initial);
  const [touched, setTouched] = useState<Touched>({});
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [askingVar, setAskingVar] = useState(false);
  const [varName, setVarName] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const buttons = draft.buttons ?? [];
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const varRef = useRef<HTMLInputElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const locale = language === 'es' ? 'es-CO' : 'en-US';

  const fixedName = editing?.name ?? null;
  const name = editorName(draft, fixedName);
  const params = useMemo(() => templateParamNames(draft.body), [draft.body]);
  const errors = useMemo(() => editorErrors(draft, fixedName), [draft, fixedName]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const bodyLength = [...draft.body].length;
  const inserts = TEMPLATE_INSERT_VARIABLES[suggestedLanguage(draft.language)];

  const show = (field: EditorField | 'examples') => attempted || !!touched[field];
  const fieldError = (field: EditorField): EditorMessage | undefined => (show(field) ? errors.fields[field] : undefined);
  const msg = (m: EditorMessage) => t(m.key, m.values);

  function set<K extends keyof EditorDraft>(key: K, value: EditorDraft[K]) {
    setFormError(null);
    setDraft((d) => ({ ...d, [key]: value }));
  }

  /** El texto cambió: las variables nuevas se prellenan con un ejemplo si se sabe. */
  function setBody(body: string) {
    setFormError(null);
    setDraft((d) => {
      const examples = { ...d.examples };
      for (const p of templateParamNames(body)) {
        if (examples[p] === undefined) examples[p] = exampleFor(p, { myName, orgName });
      }
      return { ...d, body, examples };
    });
  }

  function insertVariable(rawName: string) {
    const clean = normalizeVariableName(rawName);
    if (!clean) return;
    const el = bodyRef.current;
    const { text, cursor } = insertAtCursor(draft.body, el?.selectionStart, el?.selectionEnd, `{{${clean}}}`);
    setBody(text);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(cursor, cursor);
    });
  }

  function requestClose() {
    if (dirty && !saving) setConfirmDiscard(true);
    else onClose();
  }

  async function submit() {
    setAttempted(true);
    if (errors.any) {
      if (errors.fields.title && !editing) titleRef.current?.focus();
      else if (errors.fields.body) bodyRef.current?.focus();
      return;
    }
    setSaving(true);
    setFormError(null);
    const examples: Record<string, string> = {};
    for (const p of params) examples[p] = draft.examples[p] ?? '';
    const footer = draft.footer.trim() ? draft.footer : null;
    // Al corregir, solo si cambiaron: sin el campo, el servidor deja los botones que ya tenía
    const sendButtons = JSON.stringify(buttons) !== JSON.stringify(editing ? (initial.buttons ?? []) : []);
    try {
      const r = editing
        ? await api.patch<{ template: InboxTemplate }>(`/api/whatsapp/templates/${editing.id}`, {
            title: draft.title.trim(),
            category: draft.category,
            body: draft.body,
            footer,
            examples,
            ...(sendButtons ? { buttons } : {}),
          })
        : await api.post<{ template: InboxTemplate }>('/api/whatsapp/templates', {
            agentId: number.agentId,
            name: draftTemplateName(draft),
            title: draft.title.trim(),
            language: draft.language,
            category: draft.category,
            body: draft.body,
            footer,
            examples,
            ...(sendButtons ? { buttons } : {}),
          });
      onSaved(r.template);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      if (code === 'TEMPLATE_CREATE_LIMIT') setFormError(t('inbox.waTemplates.editor.limit'));
      else if (code === 'META_REJECTED' && err instanceof ApiError) setFormError(t('inbox.waTemplates.editor.metaError', { message: err.message }));
      else setFormError(t('inbox.waTemplates.editor.saveError'));
    } finally {
      setSaving(false);
    }
  }

  const ids = {
    title: `${uid}-title`,
    titleHelp: `${uid}-title-help`,
    language: `${uid}-lang`,
    body: `${uid}-body`,
    bodyHelp: `${uid}-body-help`,
    footer: `${uid}-footer`,
    footerHelp: `${uid}-footer-help`,
    reason: `${uid}-reason`,
  };
  const titleErr = fieldError('title');
  const bodyErr = fieldError('body');
  const footerErr = fieldError('footer');
  // Solo ilustrativa de lo que verá el cliente: la hora local del navegador, sin zona
  const previewTime = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date());
  const languages = WHATSAPP_TEMPLATE_LANGUAGES.slice(0, 8);

  return (
    <>
      <InboxDialog
        title={editing ? t('inbox.waTemplates.editor.editTitle') : t('inbox.waTemplates.editor.newTitle')}
        onClose={requestClose}
        xl
        fullOnMobile
        initialFocusRef={titleRef}
        footer={
          <>
            {formError ? (
              <p className={styles.footError} role="alert">
                {formError}
              </p>
            ) : (
              errors.any && (
                <p id={ids.reason} className={styles.footReason}>
                  {t('inbox.waTemplates.editor.fixFirst')}
                </p>
              )
            )}
            <InboxButton onClick={requestClose}>{t('inbox.waTemplates.editor.cancel')}</InboxButton>
            <InboxButton
              variant="primary"
              icon={Send}
              onClick={() => void submit()}
              loading={saving}
              aria-disabled={errors.any || undefined}
              aria-describedby={errors.any ? ids.reason : undefined}
              className={errors.any ? styles.softDisabled : undefined}
            >
              {t('inbox.waTemplates.editor.submit')}
            </InboxButton>
          </>
        }
      >
        <p className={styles.forNumber}>{t('inbox.waTemplates.editor.forNumber', { number: numberLabel(number) })}</p>
        <div className={styles.editorGrid}>
          <form
            className={styles.editorForm}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className={styles.field}>
              <label htmlFor={ids.title}>{t('inbox.waTemplates.editor.title')}</label>
              <input
                id={ids.title}
                ref={titleRef}
                className={`${styles.input} ${titleErr ? styles.invalid : ''}`}
                value={draft.title}
                maxLength={TEMPLATE_TITLE_MAX + 20}
                placeholder={t('inbox.waTemplates.editor.titlePlaceholder')}
                onChange={(e) => set('title', e.target.value)}
                onBlur={() => setTouched((x) => ({ ...x, title: true }))}
                aria-invalid={!!titleErr}
                aria-describedby={ids.titleHelp}
                autoComplete="off"
              />
              <span id={ids.titleHelp} className={titleErr ? styles.error : styles.help}>
                {titleErr ? (
                  msg(titleErr)
                ) : (
                  <>
                    {t('inbox.waTemplates.editor.metaName')} <code className={styles.mono}>{name || '—'}</code>
                    {editing && <> · {t('inbox.waTemplates.editor.fixedHelp')}</>}
                  </>
                )}
              </span>
            </div>

            <div className={styles.field}>
              <label htmlFor={ids.language}>{t('inbox.waTemplates.editor.language')}</label>
              {editing ? (
                <span id={ids.language} className={styles.fixed}>
                  {languageName(draft.language, language)}
                </span>
              ) : (
                <select id={ids.language} className={styles.input} value={draft.language} onChange={(e) => set('language', e.target.value)}>
                  {languages.map((code) => (
                    <option key={code} value={code}>
                      {languageName(code, language)}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <fieldset className={styles.fieldset}>
              <legend>{t('inbox.waTemplates.editor.category')}</legend>
              {(['UTILITY', 'MARKETING'] as const).map((cat) => {
                const key = cat === 'UTILITY' ? 'utility' : 'marketing';
                return (
                  <label key={cat} className={`${styles.choice} ${draft.category === cat ? styles.choiceOn : ''}`}>
                    <input type="radio" name={`${uid}-cat`} value={cat} checked={draft.category === cat} onChange={() => set('category', cat)} />
                    <span>
                      <b>{t(`inbox.waTemplates.editor.${key}`)}</b>
                      <span className={styles.help}>{t(`inbox.waTemplates.editor.${key}Help`)}</span>
                    </span>
                  </label>
                );
              })}
            </fieldset>

            <div className={styles.field}>
              <label htmlFor={ids.body}>{t('inbox.waTemplates.editor.body')}</label>
              <textarea
                id={ids.body}
                ref={bodyRef}
                className={`${styles.input} ${styles.textarea} ${bodyErr ? styles.invalid : ''}`}
                rows={5}
                value={draft.body}
                onChange={(e) => setBody(e.target.value)}
                onBlur={() => setTouched((x) => ({ ...x, body: true }))}
                aria-invalid={!!bodyErr}
                aria-describedby={ids.bodyHelp}
              />
              {bodyErr && (
                <span id={ids.bodyHelp} className={styles.error}>
                  {msg(bodyErr)}
                </span>
              )}
              <span className={styles.insertRow}>
                <span className={styles.inserts}>
                  {t('inbox.waTemplates.editor.insert')}
                  {inserts.map((v) => (
                    <button key={v} type="button" className={styles.insertChip} onClick={() => insertVariable(v)}>
                      {`{{${v}}}`}
                    </button>
                  ))}
                  {!askingVar && (
                    <button
                      type="button"
                      className={styles.insertMore}
                      onClick={() => {
                        setAskingVar(true);
                        requestAnimationFrame(() => varRef.current?.focus());
                      }}
                    >
                      <Plus size={13} aria-hidden="true" />
                      {t('inbox.waTemplates.editor.otherVariable')}
                    </button>
                  )}
                </span>
                <span className={`${styles.counter} ${bodyLength > WHATSAPP_TEMPLATE_LIMITS.bodyMaxChars ? styles.over : ''}`}>
                  {bodyLength.toLocaleString(locale)} / {WHATSAPP_TEMPLATE_LIMITS.bodyMaxChars.toLocaleString(locale)}
                </span>
              </span>
              {!bodyErr && <span id={ids.bodyHelp} hidden />}
              {askingVar && (
                <span className={styles.varAsk}>
                  <label className="gsSr" htmlFor={`${uid}-var`}>
                    {t('inbox.waTemplates.editor.variableName')}
                  </label>
                  <input
                    id={`${uid}-var`}
                    ref={varRef}
                    className={`${styles.input} ${styles.varInput}`}
                    value={varName}
                    placeholder={t('inbox.waTemplates.editor.variablePlaceholder')}
                    maxLength={40}
                    onChange={(e) => setVarName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        insertVariable(varName);
                        setVarName('');
                        setAskingVar(false);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setAskingVar(false);
                      }
                    }}
                  />
                  <span className={styles.mono}>{varName ? `{{${normalizeVariableName(varName)}}}` : ''}</span>
                  <InboxButton
                    onClick={() => {
                      insertVariable(varName);
                      setVarName('');
                      setAskingVar(false);
                    }}
                    disabled={!normalizeVariableName(varName)}
                  >
                    {t('inbox.waTemplates.editor.variableAdd')}
                  </InboxButton>
                  <InboxButton variant="ghost" onClick={() => setAskingVar(false)}>
                    {t('inbox.waTemplates.editor.variableCancel')}
                  </InboxButton>
                </span>
              )}
            </div>

            {params.length > 0 && (
              <fieldset className={styles.fieldset}>
                <legend>
                  {t('inbox.waTemplates.editor.examples')} <span className={styles.helpInline}>· {t('inbox.waTemplates.editor.examplesHelp')}</span>
                </legend>
                <div className={styles.examples}>
                  {params.map((p) => {
                    const id = `${uid}-ex-${p}`;
                    const err = show('examples') || touched[`ex:${p}`] ? errors.examples[p] : undefined;
                    return (
                      <div key={p} className={styles.exampleRow}>
                        <label htmlFor={id} className={styles.mono}>{`{{${p}}}`}</label>
                        <span className={styles.exampleInput}>
                          <input
                            id={id}
                            className={`${styles.input} ${err ? styles.invalid : ''}`}
                            value={draft.examples[p] ?? ''}
                            maxLength={WHATSAPP_TEMPLATE_LIMITS.paramMaxChars}
                            onChange={(e) => set('examples', { ...draft.examples, [p]: e.target.value })}
                            onBlur={() => setTouched((x) => ({ ...x, [`ex:${p}`]: true }))}
                            aria-invalid={!!err}
                            aria-describedby={err ? `${id}-err` : undefined}
                          />
                          {err && (
                            <span id={`${id}-err`} className={styles.error}>
                              {msg(err)}
                            </span>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </fieldset>
            )}

            <div className={styles.field}>
              <label htmlFor={ids.footer}>{t('inbox.waTemplates.editor.footer')}</label>
              <input
                id={ids.footer}
                className={`${styles.input} ${footerErr ? styles.invalid : ''}`}
                value={draft.footer}
                maxLength={WHATSAPP_TEMPLATE_LIMITS.footerMaxChars + 20}
                onChange={(e) => set('footer', e.target.value)}
                onBlur={() => setTouched((x) => ({ ...x, footer: true }))}
                aria-invalid={!!footerErr}
                aria-describedby={footerErr ? ids.footerHelp : undefined}
              />
              {footerErr && (
                <span id={ids.footerHelp} className={styles.error}>
                  {msg(footerErr)}
                </span>
              )}
            </div>
            {/* Botones de respuesta rápida (web-104) */}
            <fieldset className={styles.fieldset}>
              <legend>
                {t('inbox.waTemplates.editor.buttons')} <span className={styles.helpInline}>· {t('inbox.waTemplates.editor.buttonsHelp')}</span>
              </legend>
              {buttons.length > 0 && (
                <div className={styles.examples}>
                  {buttons.map((text, i) => {
                    const id = `${uid}-btn-${i}`;
                    const err = attempted || touched[`btn:${i}`] ? errors.buttons[i] : undefined;
                    return (
                      <div key={i} className={styles.buttonRow}>
                        <span className={styles.exampleInput}>
                          <input
                            id={id}
                            className={`${styles.input} ${err ? styles.invalid : ''}`}
                            value={text}
                            maxLength={WHATSAPP_TEMPLATE_LIMITS.quickReplyMaxChars}
                            aria-label={t('inbox.waTemplates.editor.buttonN', { n: i + 1 })}
                            onChange={(e) => set('buttons', buttons.map((b, j) => (j === i ? e.target.value : b)))}
                            onBlur={() => setTouched((x) => ({ ...x, [`btn:${i}`]: true }))}
                            aria-invalid={!!err}
                            aria-describedby={err ? `${id}-err` : undefined}
                          />
                          {err && (
                            <span id={`${id}-err`} className={styles.error}>
                              {msg(err)}
                            </span>
                          )}
                        </span>
                        <InboxButton
                          variant="ghost"
                          icon={X}
                          aria-label={t('inbox.waTemplates.editor.buttonRemove', { n: i + 1 })}
                          onClick={() => set('buttons', buttons.filter((_, j) => j !== i))}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
              {buttons.length < WHATSAPP_TEMPLATE_LIMITS.quickRepliesMax && (
                <button type="button" className={styles.insertMore} onClick={() => set('buttons', [...buttons, ''])}>
                  <Plus size={13} aria-hidden="true" />
                  {t('inbox.waTemplates.editor.buttonAdd')}
                </button>
              )}
            </fieldset>
            <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
          </form>

          <aside className={styles.previewCol} aria-label={t('inbox.waTemplates.editor.preview')}>
            <span className={styles.previewLabel}>{t('inbox.waTemplates.editor.preview')}</span>
            <div className={styles.waBg}>
              <div className={styles.waBubble}>
                <p className={styles.waText}>
                  {draft.body.trim()
                    ? templateSegments(draft.body).map((seg, i) =>
                        seg.kind === 'text' ? (
                          <React.Fragment key={i}>{seg.text}</React.Fragment>
                        ) : (
                          <b key={i}>{draft.examples[seg.name]?.trim() || `{{${seg.name}}}`}</b>
                        ),
                      )
                    : '…'}
                </p>
                {draft.footer.trim() && <p className={styles.waFooter}>{draft.footer}</p>}
                <span className={styles.waTime}>{previewTime}</span>
              </div>
              <TemplateButtons buttons={draft.buttons} />
            </div>
            <ul className={styles.notes}>
              <li>{t('inbox.waTemplates.editor.note1')}</li>
              <li>{t('inbox.waTemplates.editor.note2')}</li>
              <li>{t('inbox.waTemplates.editor.note3')}</li>
            </ul>
          </aside>
        </div>
      </InboxDialog>

      {confirmDiscard && (
        <InboxDialog
          title={t('inbox.waTemplates.editor.discardTitle')}
          role="alertdialog"
          describedBy={`${uid}-discard`}
          onClose={() => setConfirmDiscard(false)}
          initialFocusRef={keepRef}
          footer={
            <>
              <InboxButton ref={keepRef} onClick={() => setConfirmDiscard(false)}>
                {t('inbox.waTemplates.editor.keep')}
              </InboxButton>
              <InboxButton variant="danger" onClick={onClose}>
                {t('inbox.waTemplates.editor.discard')}
              </InboxButton>
            </>
          }
        >
          <p id={`${uid}-discard`}>{t('inbox.waTemplates.editor.discardText')}</p>
        </InboxDialog>
      )}
    </>
  );
}
