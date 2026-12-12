'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Check, Lock, Mail, Save } from 'lucide-react';
import { LINK_BUTTON_TEXT_MAX, PLAN_LIMITS } from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../../Inbox/InboxButton';
import InboxDialog from '../../Inbox/InboxDialog';
import type { PlanKey } from '../editorFormat';
import CustomFunctionFields from './CustomFunctionFields';
import McpFields, { type McpProvider, type McpValue } from './McpFields';
import ParamsTable from './ParamsTable';
import SchedulingFields from './SchedulingFields';
import KnowledgeManager from './KnowledgeManager';
import LinkDomainsPreview from './LinkDomainsPreview';
import { TOOL_ICONS } from './toolIcons';
import {
  CATALOG_ITEMS,
  catalogCreatesTool,
  buildConfig,
  emptyForm,
  formErrors,
  formFromTool,
  toolFormSignature,
  typeAvailability,
  typeLimit,
  usageCount,
  type AgentTool,
  type CreatableType,
  type FormError,
  type ToolForm as ToolFormValue,
} from './toolFormat';
import f from '../editorForm.module.css';
import styles from './Tools.module.css';


export interface ToolFormProps {
  agentId: string;
  plan: PlanKey;
  tools: AgentTool[];
  /** null = crear. */
  editing: AgentTool | null;
  /** web-51c: `?tool=knowledge` abre directo el gestor de fuentes (sin catálogo). */
  knowledgeOnly?: boolean;
  agentName: string;
  readOnly: boolean;
  /** Archivos de conocimiento de la organización (el límite del plan es por organización). */
  orgFiles: number | null;
  providers: McpProvider[];
  focusTest: boolean;
  notify: (text: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  onCancel: () => void;
  /** `stayOpen`: el MCP recién creado muestra su secreto una vez, el formulario sigue abierto. */
  onSaved: (tool: AgentTool, opts: { stayOpen: boolean }) => void;
  /** web-53: al crear, la integración de este proveedor ya elegida y sin catálogo (paso «Conectar tu tienda»). */
  presetProvider?: McpProvider;
  /** Texto del botón de cancelar (por defecto «Cancelar»). */
  cancelLabel?: string;
}

/** El formulario de una integración con el proveedor ya elegido (lo mismo que elegirlo en el catálogo). */
function presetForm(p: McpProvider): ToolFormValue {
  return {
    ...emptyForm('mcp'),
    name: p.name,
    mcpServerUrl: p.default_server_url ?? '',
    mcpServerName: p.id,
    mcpTransport: p.default_transport,
    mcpProviderId: p.id,
    mcpHeaders: p.user_configurable_headers.map((h) => ({ key: h.key, value: '' })),
  };
}

/** Agregar o editar una herramienta (web-51): catálogo a la izquierda (solo al crear) y el formulario del tipo. */
export default function ToolForm({
  agentId,
  plan,
  tools,
  editing,
  knowledgeOnly = false,
  agentName,
  readOnly,
  orgFiles,
  providers,
  focusTest,
  notify,
  onDirtyChange,
  onCancel,
  onSaved,
  presetProvider,
  cancelLabel,
}: ToolFormProps) {
  const { t } = useTranslation();
  const tt = (key: string, values?: Record<string, string | number>) => t(`agentEditor.tools.${key}`, values);
  const initial = useMemo(
    () => (editing ? formFromTool(editing) : presetProvider ? presetForm(presetProvider) : null),
    // el preset solo cuenta al abrir el formulario
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editing]
  );
  const [form, setForm] = useState<ToolFormValue | null>(initial);
  const [baseline, setBaseline] = useState<string>(initial ? toolFormSignature(initial) : '');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [webhookSecret, setWebhookSecret] = useState('');
  // web-51c: «Base de conocimiento» muestra el gestor de fuentes; no hay nada que guardar
  const [knowledge, setKnowledge] = useState(knowledgeOnly);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [emailSending, setEmailSending] = useState(false);

  const dirty = !knowledge && !!form && toolFormSignature(form) !== baseline;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);


  const set = (patch: Partial<ToolFormValue>) => setForm((prev) => (prev ? { ...prev, ...patch } : prev));
  const errors: FormError[] = form && touched ? formErrors(form) : [];

  function chooseType(type: CreatableType) {
    setKnowledge(false);
    // Cambiar de tipo conserva el nombre y la descripción que ya se escribieron
    const next = { ...emptyForm(type), name: form?.name ?? '', description: form?.description ?? '' };
    // web-78: el botón nace con un texto por defecto ("Compra aquí") que el dueño puede cambiar
    if (type === 'link_button') next.linkButtonText = tt('link.defaultText');
    setForm(next);
    if (!dirty) setBaseline(toolFormSignature(next));
    setServerError(null);
    setTouched(false);
  }

  async function save() {
    if (!form) return;
    setTouched(true);
    if (formErrors(form).length > 0) return;
    setSaving(true);
    setServerError(null);
    try {
      const body = { name: form.name.trim(), description: form.description.trim(), config: buildConfig(form) };
      if (editing) {
        const res = await api.put<{ tool: AgentTool }>(`/api/agents/${agentId}/tools/${editing.id}`, body);
        setBaseline(toolFormSignature(form));
        notify(tt('toasts.updated', { name: res.tool.name }));
        onSaved(res.tool, { stayOpen: false });
      } else {
        const res = await api.post<{ tool: AgentTool; webhookSecret?: string }>(`/api/agents/${agentId}/tools`, { type: form.type, ...body });
        setBaseline(toolFormSignature(form));
        if (res.webhookSecret) {
          // El secreto se ve una sola vez: el formulario queda abierto en modo edición para copiarlo
          setWebhookSecret(res.webhookSecret);
          notify(tt('mcp.secretCreated'));
          onSaved(res.tool, { stayOpen: true });
        } else {
          notify(tt('toasts.created', { name: res.tool.name }));
          onSaved(res.tool, { stayOpen: false });
        }
      }
    } catch (err) {
      setServerError(
        err instanceof ApiError && err.code === 'PLAN_LIMIT_REACHED'
          ? tt('toasts.planBlocked')
          : err instanceof ApiError && err.status !== 0
            ? err.message
            : tt('toasts.saveFailed')
      );
    } finally {
      setSaving(false);
    }
  }

  async function sendTestEmail() {
    if (!editing) return;
    setEmailSending(true);
    try {
      const data = await api.post<{ success: boolean }>(`/api/agents/${agentId}/tools/${editing.id}/test-email-notification`, {});
      notify(data.success ? tt('email.testSent') : tt('email.testFailed'));
    } catch (err) {
      notify(err instanceof ApiError && err.status !== 0 ? err.message : tt('email.testFailed'));
    } finally {
      setEmailSending(false);
    }
  }

  function requestCancel() {
    if (dirty && !knowledge) setConfirmLeave(true);
    else onCancel();
  }

  // ── Catálogo ─────────────────────────────────────────────────────────────
  const KnowledgeIcon = TOOL_ICONS.rag;
  const filesLimit = PLAN_LIMITS[plan].knowledgeFiles;
  const catalog = !editing && !knowledgeOnly && !presetProvider && (
    <nav className={styles.catalog} aria-label={tt('catalog.label')}>
      {CATALOG_ITEMS.map((item) => {
        if (!catalogCreatesTool(item)) {
          return (
            <div key={item}>
              <button
                type="button"
                className={styles.catalogItem}
                aria-pressed={knowledge}
                onClick={() => {
                  setKnowledge(true);
                  setServerError(null);
                }}
              >
                <span className={styles.catalogIcon} aria-hidden="true">
                  <KnowledgeIcon size={17} />
                </span>
                <span className={styles.catalogText}>
                  <span className={styles.catalogName}>{tt('types.rag')}</span>
                  <span className={styles.catalogDesc}>{tt('catalog.knowledge')}</span>
                  {orgFiles !== null && (
                    <span className={styles.catalogUsage}>
                      {filesLimit === Infinity
                        ? tt('catalog.filesUnlimited', { used: orgFiles })
                        : tt('catalog.files', { used: orgFiles, limit: filesLimit })}
                    </span>
                  )}
                </span>
              </button>
            </div>
          );
        }
        const type = item;
        const Icon = TOOL_ICONS[type];
        const availability = typeAvailability(plan, type, tools);
        const limit = typeLimit(plan, type);
        const blocked = availability.kind !== 'ok';
        return (
          <div key={type}>
            <button
              type="button"
              className={styles.catalogItem}
              aria-pressed={!knowledge && form?.type === type}
              aria-disabled={blocked || undefined}
              aria-describedby={blocked ? `cat-${type}-why` : undefined}
              onClick={() => {
                if (!blocked) chooseType(type);
              }}
            >
              <span className={styles.catalogIcon} aria-hidden="true">
                <Icon size={17} />
              </span>
              <span className={styles.catalogText}>
                <span className={styles.catalogName}>{tt(`types.${type}`)}</span>
                <span className={styles.catalogDesc}>{tt(`catalog.${type}`)}</span>
                {availability.kind === 'locked' && (
                  <span className={styles.catalogLock} id={`cat-${type}-why`}>
                    <Lock size={12} aria-hidden="true" />
                    {tt('catalog.locked')}
                  </span>
                )}
                {availability.kind === 'full' && (
                  <span className={styles.catalogLock} id={`cat-${type}-why`}>
                    {tt('catalog.full', { count: availability.limit })}
                  </span>
                )}
                {availability.kind === 'exists' && (
                  <span className={styles.catalogLock} id={`cat-${type}-why`}>
                    {tt('catalog.exists')}
                  </span>
                )}
                {availability.kind === 'ok' && limit !== null && limit !== Infinity && (
                  <span className={styles.catalogUsage}>{tt('catalog.used', { used: usageCount(type, tools), limit })}</span>
                )}
              </span>
            </button>
            {(availability.kind === 'locked' || availability.kind === 'full') && (
              <p className={styles.catalogUpgrade}>
                <Link className={f.link} href="/dashboard/billing">
                  {tt('catalog.upgrade')}
                </Link>
              </p>
            )}
          </div>
        );
      })}
    </nav>
  );

  // ── Campos por tipo ──────────────────────────────────────────────────────
  const typeFields = (v: ToolFormValue) => {
    switch (v.type) {
      case 'custom_function':
        return (
          <CustomFunctionFields
            agentId={agentId}
            form={v}
            set={set}
            errors={errors}
            savedId={editing?.id ?? null}
            dirty={dirty}
            focusTest={focusTest}
            notify={notify}
          />
        );
      case 'mcp': {
        const value: McpValue = {
          server_url: v.mcpServerUrl,
          name: v.mcpServerName,
          transport: v.mcpTransport,
          selected_tools: v.mcpSelectedTools,
          headers: v.mcpHeaders,
          providerId: v.mcpProviderId || undefined,
        };
        return (
          <McpFields
            agentId={agentId}
            toolId={editing?.id}
            oauthStatus={editing?.config['oauth_status'] === 'needs_reconnect' ? 'needs_reconnect' : 'connected'}
            value={value}
            providers={providers}
            providersLoaded
            webhookSecret={webhookSecret}
            onSecretChange={setWebhookSecret}
            notify={notify}
            error={errors.includes('mcpServerUrl') ? tt('mcp.urlRequired') : undefined}
            onChange={(p) =>
              set({
                ...(p.server_url !== undefined ? { mcpServerUrl: p.server_url } : {}),
                ...(p.name !== undefined ? { mcpServerName: p.name } : {}),
                ...(p.transport !== undefined ? { mcpTransport: p.transport } : {}),
                ...(p.selected_tools !== undefined ? { mcpSelectedTools: p.selected_tools } : {}),
                ...(p.headers !== undefined ? { mcpHeaders: p.headers } : {}),
                ...('providerId' in p ? { mcpProviderId: p.providerId ?? '' } : {}),
              })
            }
          />
        );
      }
      case 'scheduling':
        return <SchedulingFields agentId={agentId} form={v} set={set} notify={notify} />;
      case 'email_notification':
        return (
          <>
            <div className={`${f.row} ${styles.pair}`}>
              <label className={f.field}>
                <span className={f.label}>{tt('email.to')}</span>
                <input
                  className={f.input}
                  type="email"
                  value={v.emailRecipient}
                  placeholder="pedidos@tuempresa.com"
                  aria-invalid={errors.includes('emailRecipient') || undefined}
                  onChange={(e) => set({ emailRecipient: e.target.value })}
                />
                {errors.includes('emailRecipient') && <span className={f.error}>{tt('email.toInvalid')}</span>}
              </label>
              <label className={f.field}>
                <span className={f.label}>{tt('email.cc')}</span>
                <input className={f.input} value={v.emailCc} placeholder="ana@tuempresa.com, luis@tuempresa.com" onChange={(e) => set({ emailCc: e.target.value })} />
              </label>
            </div>
            <div className={`${f.row} ${styles.pair}`}>
              <label className={f.field}>
                <span className={f.label}>{tt('email.fromName')}</span>
                <input className={f.input} value={v.emailFromName} placeholder="GenSmart" onChange={(e) => set({ emailFromName: e.target.value })} />
              </label>
              <label className={f.field}>
                <span className={f.label}>{tt('email.replyTo')}</span>
                <input className={f.input} type="email" value={v.emailReplyTo} onChange={(e) => set({ emailReplyTo: e.target.value })} />
              </label>
            </div>
            <label className={f.field}>
              <span className={f.label}>{tt('email.subject')}</span>
              <input className={f.input} value={v.emailSubject} placeholder={tt('email.subjectPlaceholder')} onChange={(e) => set({ emailSubject: e.target.value })} />
              <span className={f.help}>{tt('email.subjectHint')}</span>
            </label>
            <label className={f.field}>
              <span className={f.label}>{tt('email.body')}</span>
              <textarea className={f.textarea} rows={6} value={v.emailBody} onChange={(e) => set({ emailBody: e.target.value })} />
              <span className={f.help}>{tt('email.bodyHint')}</span>
            </label>
            <ParamsTable
              label={tt('email.params')}
              rows={v.emailParams}
              withDescription
              blank={{ name: '', type: 'string', required: false, description: '' }}
              onChange={(emailParams) => set({ emailParams })}
            />
            <section className={styles.box} aria-labelledby="email-test-title">
              <div className={styles.boxHead}>
                <h3 id="email-test-title" className={styles.boxTitle}>
                  {tt('email.testTitle')}
                </h3>
                <InboxButton icon={Mail} loading={emailSending} disabled={!editing} onClick={() => void sendTestEmail()}>
                  {tt('email.testSend')}
                </InboxButton>
              </div>
              <p className={f.help}>{editing ? (dirty ? tt('email.testsSaved') : tt('email.testHint')) : tt('email.saveFirst')}</p>
            </section>
          </>
        );
      case 'link_button':
        return (
          <>
            <label className={f.field}>
              <span className={f.label}>{tt('link.buttonText')}</span>
              <input
                className={f.input}
                value={v.linkButtonText}
                maxLength={LINK_BUTTON_TEXT_MAX}
                placeholder={tt('link.defaultText')}
                aria-invalid={errors.includes('linkButtonText') || undefined}
                onChange={(e) => set({ linkButtonText: e.target.value })}
              />
              <span className={errors.includes('linkButtonText') ? f.error : f.help}>
                {tt('link.buttonTextHint', { max: LINK_BUTTON_TEXT_MAX })}
              </span>
            </label>
            <label className={f.field}>
              <span className={f.label}>{tt('link.allowed')}</span>
              <textarea
                className={f.textarea}
                rows={4}
                value={v.linkAllowed}
                placeholder={'https://baulito.co/productos/\nbaulito.co'}
                aria-invalid={errors.includes('linkAllowed') || errors.includes('linkAllowedInvalid') || undefined}
                onChange={(e) => set({ linkAllowed: e.target.value })}
              />
              {errors.includes('linkAllowed') && <span className={f.error}>{tt('link.allowedRequired')}</span>}
              {errors.includes('linkAllowedInvalid') && <span className={f.error}>{tt('link.allowedInvalid')}</span>}
              <span className={f.help}>{tt('link.allowedHint')}</span>
            </label>
            <LinkDomainsPreview value={v.linkAllowed} tt={tt} />
            <p className={f.help}>{tt('link.howItWorks')}</p>
          </>
        );
      case 'web_scraping':
      case 'rag':
        return (
          <label className={f.field}>
            <span className={f.label}>{tt('scraping.domains')}</span>
            <textarea className={f.textarea} rows={2} value={v.allowedDomains} placeholder="example.com, docs.example.com" onChange={(e) => set({ allowedDomains: e.target.value })} />
            <span className={f.help}>{tt('scraping.domainsHint')}</span>
          </label>
        );
      default:
        return null;
    }
  };

  const isCf = form?.type === 'custom_function';

  return (
    <section className={styles.editor} aria-labelledby="tool-form-title">
      <header className={styles.editorHead}>
        <h2 id="tool-form-title" className={styles.editorTitle}>
          {knowledgeOnly
            ? tt('knowledge.title')
            : editing
              ? tt('form.editTitle', { name: editing.name })
              : presetProvider
                ? tt('form.connectTitle', { name: presetProvider.name })
                : tt('form.addTitle')}
        </h2>
      </header>
      <div className={styles.panes}>
        {catalog}
        <div className={styles.formPane}>
          {knowledge ? (
            <KnowledgeManager agentId={agentId} agentName={agentName} plan={plan} readOnly={readOnly} notify={notify} />
          ) : !form ? (
            <p className={styles.formEmpty}>{tt('form.pickType')}</p>
          ) : (
            <>
              {serverError && (
                <p className={`${styles.status} ${styles.statusErr}`} role="alert">
                  {serverError}
                </p>
              )}
              <div className={`${f.row} ${styles.pair}`}>
                <label className={f.field}>
                  <span className={f.label}>{tt('form.name')}</span>
                  <input
                    className={f.input}
                    value={form.name}
                    maxLength={255}
                    placeholder={tt(`form.namePlaceholder.${form.type}`)}
                    aria-invalid={errors.includes('name') || undefined}
                    onChange={(e) => set({ name: e.target.value })}
                  />
                  {errors.includes('name') && <span className={f.error}>{tt('form.nameRequired')}</span>}
                </label>
                {isCf && (
                  <div className={f.field}>
                    <label className={f.label} htmlFor="cf-url">
                      {tt('cf.methodUrl')}
                    </label>
                    <span className={styles.methodRow}>
                      <select className={f.select} value={form.httpMethod} aria-label={tt('cf.method')} onChange={(e) => set({ httpMethod: e.target.value })}>
                        {['GET', 'POST', 'PUT', 'PATCH'].map((m) => (
                          <option key={m}>{m}</option>
                        ))}
                      </select>
                      <input
                        id="cf-url"
                        className={f.input}
                        value={form.endpointUrl}
                        placeholder="https://api.tuempresa.com/stock"
                        aria-invalid={errors.includes('endpointUrl') || undefined}
                        onChange={(e) => set({ endpointUrl: e.target.value })}
                      />
                    </span>
                    {errors.includes('endpointUrl') && <span className={f.error}>{tt('cf.urlInvalid')}</span>}
                  </div>
                )}
              </div>
              <label className={f.field}>
                <span className={f.label}>{isCf ? tt('cf.when') : tt('form.description')}</span>
                <input
                  className={f.input}
                  value={form.description}
                  maxLength={1000}
                  placeholder={isCf ? tt('cf.whenPlaceholder') : ''}
                  onChange={(e) => set({ description: e.target.value })}
                />
                <span className={f.help}>{isCf ? tt('cf.whenHint') : tt('form.descriptionHint')}</span>
              </label>
              {typeFields(form)}
            </>
          )}
        </div>
      </div>
      <footer className={styles.editorFoot}>
        {knowledge ? (
          // Las fuentes se guardan al subirlas: no hay cambios pendientes ni nada que confirmar
          <InboxButton variant="primary" icon={Check} onClick={onCancel}>
            {tt('knowledge.done')}
          </InboxButton>
        ) : (
          <>
            <InboxButton onClick={requestCancel}>{cancelLabel ?? t('common.cancel')}</InboxButton>
            <InboxButton variant="primary" icon={Save} loading={saving} disabled={!form} onClick={() => void save()}>
              {tt('form.save')}
            </InboxButton>
          </>
        )}
      </footer>

      {confirmLeave && (
        <InboxDialog
          title={t('agentEditor.leave.title')}
          onClose={() => setConfirmLeave(false)}
          role="alertdialog"
          describedBy="tool-leave-body"
          footer={
            <>
              <InboxButton onClick={() => setConfirmLeave(false)}>{t('common.cancel')}</InboxButton>
              <InboxButton
                onClick={() => {
                  setConfirmLeave(false);
                  onCancel();
                }}
              >
                {t('agentEditor.leave.discard')}
              </InboxButton>
              <InboxButton
                variant="primary"
                loading={saving}
                data-autofocus
                onClick={() => {
                  setConfirmLeave(false);
                  void save();
                }}
              >
                {tt('form.save')}
              </InboxButton>
            </>
          }
        >
          <p id="tool-leave-body">{tt('form.leaveBody')}</p>
        </InboxDialog>
      )}
    </section>
  );
}
