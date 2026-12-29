'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Database, Lock, PlayCircle, RotateCcw, Sparkles, TriangleAlert } from 'lucide-react';
import {
  DEFAULT_PROACTIVE_CADENCE,
  DEFAULT_PROACTIVE_CURRENCY,
  PROACTIVE_CURRENCIES,
  PROACTIVE_MAX_ATTEMPTS,
  PROACTIVE_OBJECTIVES,
  applySuggestionChange,
  validateCadence,
  type ProactiveCadence,
  type ProactiveConfig,
  type ProactiveCurrency,
  type ProactiveEstimatedValue,
  type ProactiveObjective,
  type SuggestionChange,
} from '@gensmart/shared';
import AppointmentSection, { appointmentsValid } from './AppointmentSection';
import CadenceEditor from './CadenceEditor';
import ProactiveResults from './ProactiveResults';
import type { ProactiveResults as ProactiveResultsData } from '@/lib/proactive-results';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import AppButton from '@/components/app/AppButton/AppButton';
import Notice from '@/components/app/Notice/Notice';
import InboxSwitch from '@/components/app/Inbox/InboxSwitch';
import { formatDateTime } from '@/lib/formatters';
import {
  formatClock,
  goalWhen,
  metricsList,
  noDoubleDot,
  shortDuration,
  suggestedTemplateKey,
  toolLabels,
  toolName,
  toolRunText,
  usableTemplates,
  type AppointmentMetrics,
  type ProactiveGoal, type ProactivePurchaseLink,
  type ProactiveTemplate,
  type ProactiveTool,
  type ProactiveToolRun,
} from './proactiveFormat';
import form from './editorForm.module.css';
import styles from './ProactiveTab.module.css';
import resultStyles from './ProactiveResults.module.css';

interface ProactiveResponse {
  config: ProactiveConfig;
  planAllows: boolean;
  globalEnabled: boolean;
  timezone?: string;
  whatsappConnected?: boolean;
  /** web-104: tiene la agenda activa (sección "Citas"). */
  hasScheduling?: boolean;
  /** web-99b: los tiempos recomendados por objetivo (Admin o código). */
  presets?: Record<ProactiveObjective, ProactiveCadence>;
}

interface TemplatesResponse {
  templates: ProactiveTemplate[];
  paymentWarning: 'missing' | 'possible' | null;
}

interface SimConversation {
  id: string;
  channel: string;
  status: string;
  contactName: string | null;
  lastMessageAt: string | null;
}

interface Simulation {
  attempt: number;
  cycle: number;
  scheduledFor: string | null;
  step: string;
  switchesOff: string[];
  rule: string | null;
  /** web-102b: con `rule` = 'goal_reached', la cita o el pedido. */
  goal?: ProactiveGoal;
  /** web-110: ya se le envió un link de compra. */
  purchaseLink?: ProactivePurchaseLink | null;
  kind: 'text' | 'template' | null;
  /** web-99e: el primer mensaje se bloqueó por repetir y hubo una segunda redacción. */
  retry?: { blockedMessage: string; blockedReason: string; secondMessage?: string | null } | null;
  decision: { should_send: boolean; message: string; reason: string; stage: string; opted_out: boolean; customer_said_when: string | null } | null;
  template: { name: string; preview: string } | null;
  /** web-101: las consultas que hizo, con un resumen sin datos personales. */
  tools?: ProactiveToolRun[];
}

interface Metrics {
  sent: number;
  replied: number;
  skippedByAi: number;
  optedOut: number;
  /** web-102b: ya había agendado o comprado. */
  goalReached?: number;
  /** web-104b: pidió una hora fuera de la ventana. */
  requestedOutside?: number;
  /** web-99e: intentos con segunda redacción. */
  retried?: number;
  /** web-101: enviados que usaron una consulta con datos. */
  withData?: number;
  /** web-104 */
  appointments?: AppointmentMetrics;
}

export interface ProactiveTabPreload {
  data: ProactiveResponse;
  templates?: TemplatesResponse | null;
  conversations?: SimConversation[];
  metrics?: Metrics | null;
  /** Solo pruebas: un resultado del simulador ya cargado. */
  simulation?: Simulation | null;
  /** web-101: las consultas que puede hacer el agente. */
  tools?: ProactiveTool[] | null;
  /** web-102 */
  results?: ProactiveResultsData | null;
}

export interface ProactiveTabProps {
  agentId: string;
  /** Datos ya cargados (render estático en las pruebas): no se piden a la API al montar. */
  preload?: ProactiveTabPreload;
  /** Miembros: no ven ni cambian la configuración (la API es solo de owner y admin). */
  readOnly: boolean;
  notify: (text: string) => void;
}

/** web-99: pestaña "Seguimiento proactivo" del editor del agente (B5). */
export default function ProactiveTab({ agentId, readOnly, notify, preload }: ProactiveTabProps) {
  const { t, language } = useTranslation();
  const ids = { objective: useId(), start: useId(), end: useId(), template: useId(), conv: useId(), toggleHelp: useId(), cadence: useId(), tools: useId(), value: useId() };
  const [data, setData] = useState<ProactiveResponse | null>(preload?.data ?? null);
  const [draft, setDraft] = useState<ProactiveConfig | null>(preload?.data.config ?? null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>(preload ? 'ready' : 'loading');
  const [saving, setSaving] = useState(false);
  // web-102: cuántas veces se guardó (los resultados se vuelven a pedir) y la moneda elegida sin montos todavía
  const [savedVersion, setSavedVersion] = useState(0);
  const [currency, setCurrency] = useState<ProactiveCurrency>(preload?.data.config.estimated_value?.currency ?? DEFAULT_PROACTIVE_CURRENCY);
  const [suggestion, setSuggestion] = useState<{ objective: ProactiveObjective; why: string } | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [templates, setTemplates] = useState<TemplatesResponse | null>(preload?.templates ?? null);
  const [creatingTemplate, setCreatingTemplate] = useState(false);
  const [conversations, setConversations] = useState<SimConversation[]>(preload?.conversations ?? []);
  const [simConv, setSimConv] = useState(preload?.conversations?.[0]?.id ?? '');
  const [simulating, setSimulating] = useState(false);
  const [simulation, setSimulation] = useState<Simulation | null>(preload?.simulation ?? null);
  const [metrics, setMetrics] = useState<Metrics | null>(preload?.metrics ?? null);

  // web-101: null = sin cargar todavía o no se pudo (puede tardar: consulta a los servidores de las herramientas)
  const [tools, setTools] = useState<ProactiveTool[] | null>(preload?.tools ?? null);
  const [toolsState, setToolsState] = useState<'loading' | 'ready' | 'error'>(preload ? 'ready' : 'loading');

  // web-103: "Aplicar" cambia la cadencia desde fuera del editor, que guarda lo escrito: se vuelve a montar
  const [appliedVersion, setAppliedVersion] = useState(0);
  const timingRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get<ProactiveResponse>(`/api/agents/${agentId}/proactive`);
      setData(res);
      setDraft(res.config);
      setCurrency(res.config.estimated_value?.currency ?? DEFAULT_PROACTIVE_CURRENCY);
      setState('ready');
      if (!res.planAllows) return;
      api
        .get<{ tools: ProactiveTool[] }>(`/api/agents/${agentId}/proactive/tools`)
        .then((r) => {
          setTools(r.tools);
          setToolsState('ready');
        })
        .catch(() => setToolsState('error'));
      const [convs, m] = await Promise.all([
        api.get<{ conversations: SimConversation[] }>(`/api/agents/${agentId}/proactive/conversations`).catch(() => ({ conversations: [] })),
        api.get<Metrics>(`/api/agents/${agentId}/proactive/metrics`).catch(() => null),
      ]);
      setConversations(convs.conversations);
      setSimConv((prev) => prev || convs.conversations[0]?.id || '');
      setMetrics(m);
      if (res.whatsappConnected) {
        setTemplates(await api.get<TemplatesResponse>(`/api/whatsapp/templates?agentId=${agentId}`).catch(() => null));
      }
    } catch {
      setState('error');
    }
  }, [agentId]);

  useEffect(() => {
    if (!readOnly && !preload) void load();
  }, [load, readOnly, preload]);

  if (readOnly) {
    return (
      <div className={form.stack}>
        <Notice kind="info">{t('agentEditor.proactive.membersOnly')}</Notice>
      </div>
    );
  }
  if (state === 'loading') {
    return (
      <div className={form.spinnerRow}>
        <span className={form.spinner} aria-hidden="true" />
        <span className={form.help}>{t('agentEditor.proactive.loading')}</span>
      </div>
    );
  }
  if (state === 'error' || !data || !draft) {
    return (
      <div className={form.stack}>
        <Notice
          kind="error"
          action={
            <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => void load()}>
              {t('agentEditor.proactive.retry')}
            </AppButton>
          }
        >
          {t('agentEditor.proactive.loadError')}
        </Notice>
      </div>
    );
  }

  // Solo y Starter: candado y el llamado a mejorar el plan
  if (!data.planAllows) {
    return (
      <div className={form.stack}>
        <section className={`${form.section} ${styles.locked}`} aria-labelledby="proactive-locked-title">
          <div className={form.sectionHead}>
            <span className={styles.lockIcon} aria-hidden="true">
              <Lock size={18} />
            </span>
            <div className={form.sectionText}>
              <h2 id="proactive-locked-title" className={form.sectionTitle}>
                {t('agentEditor.proactive.title')}
              </h2>
              <p className={form.sectionDesc}>{t('agentEditor.proactive.lockedText')}</p>
            </div>
          </div>
          <div>
            <Link className={styles.upgrade} href="/dashboard/billing">
              {t('agentEditor.proactive.upgrade')}
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const patch = (p: Partial<ProactiveConfig>) => setDraft((prev) => (prev ? { ...prev, ...p } : prev));
  const dirty = JSON.stringify(draft) !== JSON.stringify(data.config);
  const usable = usableTemplates(templates?.templates ?? []);
  const presetCadence = data.presets?.[draft.objective] ?? DEFAULT_PROACTIVE_CADENCE[draft.objective];
  const custom = draft.cadence_mode === 'custom';
  const activeCadence = custom && draft.custom_cadence ? draft.custom_cadence : presetCadence;
  const cadenceErrors = custom ? validateCadence(draft.custom_cadence) : [];
  const dur = (min: number) => {
    const d = shortDuration(min);
    return t(`agentEditor.proactive.short.${d.unit}`, { count: d.value });
  };
  const summaryParts = [
    t('agentEditor.proactive.summary.first', { time: dur(activeCadence.attempt1.afterAgentReplyMin) }),
    ...(activeCadence.attempt2 ? [t('agentEditor.proactive.summary.second', { time: dur(activeCadence.attempt2.afterCustomerMin) })] : []),
    ...(activeCadence.attempt3 ? [t('agentEditor.proactive.summary.third', { time: dur(activeCadence.attempt3.afterCustomerMin) })] : []),
  ];
  const summary = noDoubleDot(t('agentEditor.proactive.summary.text', {
    steps:
      summaryParts.length > 1
        ? `${summaryParts.slice(0, -1).join(', ')} ${t('agentEditor.proactive.summary.and')} ${summaryParts[summaryParts.length - 1]}`
        : summaryParts[0]!,
    start: formatClock(draft.quiet_hours.start, language),
    end: formatClock(draft.quiet_hours.end, language),
  }));
  const canSave = dirty && cadenceErrors.length === 0 && appointmentsValid(draft.appointments);
  const noTools = toolsState === 'ready' && (tools ?? []).length === 0;
  const setMode = (mode: 'preset' | 'custom') =>
    patch(mode === 'custom' ? { cadence_mode: 'custom', custom_cadence: draft.custom_cadence ?? presetCadence } : { cadence_mode: 'preset' });
  const selected = (templates?.templates ?? []).find((tpl) => tpl.id === draft.template_id) ?? null;

  // web-102: sin ningún monto no hay valor estimado
  const estimated = draft.estimated_value;
  const setEstimated = (change: Partial<ProactiveEstimatedValue>) => {
    const { appointment, qualified_lead, currency: cur } = { currency, ...estimated, ...change };
    const empty = appointment === undefined && qualified_lead === undefined;
    patch({
      estimated_value: empty
        ? undefined
        : { ...(appointment === undefined ? {} : { appointment }), ...(qualified_lead === undefined ? {} : { qualified_lead }), currency: cur },
    });
  };

  /** Carga la sugerencia en el formulario. No guarda: eso lo decide el dueño. */
  function applySuggestion(change: SuggestionChange) {
    patch({ cadence_mode: 'custom', custom_cadence: applySuggestionChange(activeCadence, change) });
    setAppliedVersion((v) => v + 1);
    timingRef.current?.focus({ preventScroll: true });
    timingRef.current?.scrollIntoView({ block: 'center' });
    notify(t('agentEditor.proactive.suggestions.applied'));
  }

  async function save(next: ProactiveConfig) {
    setSaving(true);
    try {
      const res = await api.put<ProactiveResponse>(`/api/agents/${agentId}/proactive`, {
        enabled: next.enabled,
        objective: next.objective,
        preset: next.objective,
        quiet_hours: next.quiet_hours,
        template_id: next.template_id,
        cadence_mode: next.cadence_mode,
        use_tools: next.use_tools,
        estimated_value: next.estimated_value ?? null,
        ...(next.appointments ? { appointments: next.appointments } : {}),
        ...(next.cadence_mode === 'custom' ? { custom_cadence: next.custom_cadence } : {}),
      });
      setData((prev) => (prev ? { ...prev, ...res, timezone: prev.timezone, whatsappConnected: prev.whatsappConnected, hasScheduling: prev.hasScheduling } : prev));
      setDraft(res.config);
      setSavedVersion((v) => v + 1);
      notify(t('agentEditor.proactive.saved'));
    } catch (err) {
      notify(
        err instanceof ApiError && err.code === 'PLAN_LIMIT'
          ? t('agentEditor.proactive.planError')
          : err instanceof ApiError && err.code === 'INVALID_CADENCE'
            ? t('agentEditor.proactive.cadenceInvalid')
            : t('agentEditor.proactive.saveError')
      );
    } finally {
      setSaving(false);
    }
  }

  async function suggest() {
    setSuggesting(true);
    setSuggestion(null);
    try {
      setSuggestion(await api.post<{ objective: ProactiveObjective; why: string }>(`/api/agents/${agentId}/proactive/suggest-objective`));
    } catch (err) {
      notify(err instanceof ApiError && err.code === 'EMPTY_PROMPT' ? t('agentEditor.proactive.suggestEmpty') : t('agentEditor.proactive.suggestError'));
    } finally {
      setSuggesting(false);
    }
  }

  async function createSuggested() {
    setCreatingTemplate(true);
    try {
      const res = await api.post<{ created: ProactiveTemplate[]; skipped: Array<{ reason: string }> }>('/api/whatsapp/templates/suggested', {
        agentId,
        keys: [suggestedTemplateKey(draft!.objective)],
      });
      const created = res.created[0];
      if (created) {
        patch({ template_id: created.id });
        notify(t('agentEditor.proactive.templateCreated'));
      } else {
        notify(t('agentEditor.proactive.templateExists'));
      }
      setTemplates(await api.get<TemplatesResponse>(`/api/whatsapp/templates?agentId=${agentId}`).catch(() => templates));
    } catch {
      notify(t('agentEditor.proactive.templateCreateError'));
    } finally {
      setCreatingTemplate(false);
    }
  }

  async function simulate() {
    if (!simConv) return;
    setSimulating(true);
    setSimulation(null);
    try {
      setSimulation(await api.post<Simulation>(`/api/agents/${agentId}/proactive/simulate`, { conversationId: simConv }));
    } catch {
      notify(t('agentEditor.proactive.simError'));
    } finally {
      setSimulating(false);
    }
  }

  const ruleText = (rule: string) => {
    const key = rule.startsWith('ai:') ? 'ai' : rule;
    const text = t(`agentEditor.proactive.rules.${key}`);
    return text.startsWith('agentEditor.') ? rule : text;
  };

  return (
    <div className={form.stack}>
      {!data.globalEnabled && <Notice kind="info">{t('agentEditor.proactive.globalOff')}</Notice>}

      {/* Interruptor y objetivo */}
      <section className={form.section} aria-labelledby="proactive-title">
        <div className={form.sectionHead}>
          <span className={styles.headIcon} aria-hidden="true">
            <RotateCcw size={18} />
          </span>
          <div className={form.sectionText}>
            <h2 id="proactive-title" className={form.sectionTitle}>
              {t('agentEditor.proactive.title')}
            </h2>
            <p className={form.sectionDesc}>{t('agentEditor.proactive.intro')}</p>
          </div>
        </div>
        <div className={form.switchRow}>
          <span id={ids.toggleHelp}>{t('agentEditor.proactive.toggle')}</span>
          <InboxSwitch
            checked={draft.enabled}
            label={t('agentEditor.proactive.toggle')}
            describedBy={ids.toggleHelp}
            onChange={(enabled) => patch({ enabled })}
          />
        </div>

        <div className={form.field}>
          <label className={form.label} htmlFor={ids.objective}>
            {t('agentEditor.proactive.objective')}
          </label>
          <div className={styles.objectiveRow}>
            <select
              id={ids.objective}
              className={form.select}
              value={draft.objective}
              onChange={(e) => patch({ objective: e.target.value as ProactiveObjective, preset: e.target.value as ProactiveObjective })}
            >
              {PROACTIVE_OBJECTIVES.map((o) => (
                <option key={o} value={o}>
                  {t(`agentEditor.proactive.objectives.${o}`)}
                </option>
              ))}
            </select>
            <AppButton size="sm" variant="secondary" fullWidth={false} loading={suggesting} onClick={() => void suggest()}>
              <Sparkles size={14} aria-hidden="true" />
              {t('agentEditor.proactive.suggest')}
            </AppButton>
          </div>
          {suggestion && (
            <div className={styles.suggestion} role="status">
              <p className={styles.suggestionText}>
                <strong>{t(`agentEditor.proactive.objectives.${suggestion.objective}`)}</strong> — {suggestion.why}
              </p>
              <div className={form.inline}>
                <AppButton
                  size="sm"
                  fullWidth={false}
                  onClick={() => {
                    patch({ objective: suggestion.objective, preset: suggestion.objective });
                    setSuggestion(null);
                  }}
                >
                  {t('agentEditor.proactive.useSuggestion')}
                </AppButton>
                <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => setSuggestion(null)}>
                  {t('agentEditor.proactive.dismiss')}
                </AppButton>
              </div>
            </div>
          )}
        </div>

        {/* Cadencia: recomendados (Admin o código) o personalizados (web-99b) */}
        <div className={form.field} ref={timingRef} tabIndex={-1} role="group" aria-labelledby={ids.cadence}>
          <span className={form.label} id={ids.cadence}>
            {t('agentEditor.proactive.cadence')}
          </span>
          <div className={styles.modeRow} role="radiogroup" aria-labelledby={ids.cadence}>
            <label className={styles.modeOption}>
              <input type="radio" name={ids.cadence} checked={!custom} onChange={() => setMode('preset')} />
              {t('agentEditor.proactive.mode.preset', { objective: t(`agentEditor.proactive.objectives.${draft.objective}`) })}
            </label>
            <label className={styles.modeOption}>
              <input type="radio" name={ids.cadence} checked={custom} onChange={() => setMode('custom')} />
              {t('agentEditor.proactive.mode.custom')}
            </label>
          </div>
          {custom && draft.custom_cadence ? (
            <CadenceEditor key={appliedVersion} value={draft.custom_cadence} onChange={(c) => patch({ custom_cadence: c })} />
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{t('agentEditor.proactive.attempt')}</th>
                  <th scope="col">{t('agentEditor.proactive.when')}</th>
                </tr>
              </thead>
              <tbody>
                {[
                  presetCadence.attempt1.afterAgentReplyMin,
                  presetCadence.attempt2?.afterCustomerMin ?? null,
                  presetCadence.attempt3?.afterCustomerMin ?? null,
                ].map((min, i) => {
                  const p = min === null ? null : shortDuration(min);
                  return (
                    <tr key={i}>
                      <td>{i + 1}</td>
                      <td>
                        {p
                          ? t(i === 0 ? 'agentEditor.proactive.afterAgent' : 'agentEditor.proactive.afterCustomer', {
                              time: t(`agentEditor.proactive.units.${p.unit}`, { count: p.value }),
                            })
                          : t('agentEditor.proactive.attemptOff')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <p className={styles.summary}>{summary}</p>
          <span className={form.help}>{t('agentEditor.proactive.maxAttempts', { count: PROACTIVE_MAX_ATTEMPTS })}</span>
        </div>

        {/* Horario silencioso */}
        <div className={form.field}>
          <span className={form.label}>{t('agentEditor.proactive.quietHours')}</span>
          <div className={form.inline}>
            <label className={form.suffix} htmlFor={ids.start}>
              {t('agentEditor.proactive.from')}
            </label>
            <input
              id={ids.start}
              type="time"
              className={form.input}
              value={draft.quiet_hours.start}
              onChange={(e) => patch({ quiet_hours: { ...draft.quiet_hours, start: e.target.value } })}
            />
            <label className={form.suffix} htmlFor={ids.end}>
              {t('agentEditor.proactive.to')}
            </label>
            <input
              id={ids.end}
              type="time"
              className={form.input}
              value={draft.quiet_hours.end}
              onChange={(e) => patch({ quiet_hours: { ...draft.quiet_hours, end: e.target.value } })}
            />
          </div>
          <span className={form.help}>{t('agentEditor.proactive.timezone', { tz: data.timezone ?? 'America/Bogota' })}</span>
        </div>

        {/* Datos reales con las herramientas de consulta (web-101) */}
        <div className={form.field}>
          <div className={form.switchRow}>
            <span id={ids.tools}>{t('agentEditor.proactive.tools.toggle')}</span>
            <InboxSwitch
              checked={draft.use_tools && !noTools}
              disabled={noTools}
              label={t('agentEditor.proactive.tools.toggle')}
              describedBy={ids.tools}
              onChange={(use_tools) => patch({ use_tools })}
            />
          </div>
          {toolsState === 'loading' ? (
            <span className={form.help}>{t('agentEditor.proactive.tools.loading')}</span>
          ) : toolsState === 'error' ? (
            <span className={form.help}>{t('agentEditor.proactive.tools.error')}</span>
          ) : noTools ? (
            <span className={form.help}>{t('agentEditor.proactive.tools.none')}</span>
          ) : (
            <ul className={styles.toolList} aria-label={t('agentEditor.proactive.tools.list')}>
              {toolLabels(tools ?? [], t).map((label) => (
                <li key={label} className={form.chip}>
                  {label}
                </li>
              ))}
            </ul>
          )}
          {!noTools && <span className={form.help}>{t('agentEditor.proactive.tools.note')}</span>}
        </div>

        {/* Plantilla del tercer intento */}
        <div className={form.field}>
          <label className={form.label} htmlFor={ids.template}>
            {t('agentEditor.proactive.template')}
          </label>
          {!data.whatsappConnected ? (
            <span className={form.help}>{t('agentEditor.proactive.templateNoWhatsApp')}</span>
          ) : (
            <>
              <span className={form.help}>{t('agentEditor.proactive.templateHelp')}</span>
              {usable.length > 0 ? (
                <select
                  id={ids.template}
                  className={form.select}
                  value={draft.template_id ?? ''}
                  onChange={(e) => patch({ template_id: e.target.value || null })}
                >
                  <option value="">{t('agentEditor.proactive.templateNone')}</option>
                  {usable.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {(tpl.title || tpl.name) + ` (${tpl.language})`}
                    </option>
                  ))}
                </select>
              ) : (
                <div>
                  <AppButton size="sm" variant="secondary" fullWidth={false} loading={creatingTemplate} onClick={() => void createSuggested()}>
                    {t('agentEditor.proactive.createSuggested')}
                  </AppButton>
                </div>
              )}
              {selected && selected.status !== 'APPROVED' && (
                <span className={form.help}>{t('agentEditor.proactive.templatePending', { status: selected.status })}</span>
              )}
              {selected && selected.category === 'MARKETING' && (
                <p className={styles.warn}>
                  <TriangleAlert size={14} aria-hidden="true" />
                  {t('agentEditor.proactive.templateMarketing')}
                </p>
              )}
              {templates?.paymentWarning && (
                <p className={styles.warn}>
                  <TriangleAlert size={14} aria-hidden="true" />
                  {t(templates.paymentWarning === 'missing' ? 'agentEditor.proactive.paymentMissing' : 'agentEditor.proactive.paymentPossible')}
                </p>
              )}
            </>
          )}
        </div>

        {/* Valor estimado (web-102) */}
        <div className={form.field} role="group" aria-labelledby={ids.value}>
          <span className={form.label} id={ids.value}>
            {t('agentEditor.proactive.value.title')}
          </span>
          <span className={form.help}>{t('agentEditor.proactive.value.help')}</span>
          <div className={resultStyles.values}>
            {(['appointment', 'qualified_lead'] as const).map((key) => (
              <label key={key}>
                {t(`agentEditor.proactive.value.${key}`)}
                <input
                  type="number"
                  min={0}
                  max={1_000_000_000}
                  step="any"
                  inputMode="decimal"
                  className={form.input}
                  value={estimated?.[key] ?? ''}
                  onChange={(e) => {
                    const n = e.target.valueAsNumber;
                    setEstimated({ [key]: n > 0 ? Math.min(n, 1_000_000_000) : undefined });
                  }}
                />
              </label>
            ))}
            <label>
              {t('agentEditor.proactive.value.currency')}
              <select
                className={form.select}
                value={estimated?.currency ?? currency}
                onChange={(e) => {
                  const next = e.target.value as ProactiveCurrency;
                  setCurrency(next);
                  setEstimated({ currency: next });
                }}
              >
                {PROACTIVE_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className={styles.saveRow}>
          <AppButton size="sm" fullWidth={false} loading={saving} disabled={!canSave} onClick={() => void save(draft)}>
            {t('agentEditor.proactive.save')}
          </AppButton>
        </div>
      </section>

      {/* Citas (web-104) */}
      {data.hasScheduling && (
        <AppointmentSection
          agentId={agentId}
          value={draft.appointments}
          onChange={(appointments) => patch({ appointments })}
          whatsappConnected={data.whatsappConnected === true}
          templates={templates?.templates ?? null}
          metrics={metrics?.appointments ?? null}
          saving={saving}
          canSave={canSave}
          onSave={() => void save(draft)}
        />
      )}

      {/* Simulador */}
      <section className={form.section} aria-labelledby="proactive-sim-title">
        <div className={form.sectionText}>
          <h2 id="proactive-sim-title" className={form.sectionTitle}>
            {t('agentEditor.proactive.simTitle')}
          </h2>
          <p className={form.sectionDesc}>{t('agentEditor.proactive.simDesc')}</p>
        </div>
        {conversations.length === 0 ? (
          <p className={form.help}>{t('agentEditor.proactive.simEmpty')}</p>
        ) : (
          <div className={styles.objectiveRow}>
            <select
              id={ids.conv}
              className={form.select}
              aria-label={t('agentEditor.proactive.simPick')}
              value={simConv}
              onChange={(e) => setSimConv(e.target.value)}
            >
              {conversations.map((c) => (
                <option key={c.id} value={c.id}>
                  {(c.contactName ?? t('agentEditor.proactive.noName')) +
                    ` · ${c.channel}` +
                    (c.lastMessageAt ? ` · ${formatDateTime(c.lastMessageAt, language)}` : '')}
                </option>
              ))}
            </select>
            <AppButton size="sm" variant="secondary" fullWidth={false} loading={simulating} onClick={() => void simulate()}>
              <PlayCircle size={14} aria-hidden="true" />
              {t('agentEditor.proactive.simRun')}
            </AppButton>
          </div>
        )}
        {simulation && (
          <div className={styles.simResult} role="status">
            {simulation.goal ? (
              <p className={styles.simLine}>
                <strong>
                  {t(`agentEditor.proactive.simGoal.${simulation.goal.kind}`, { when: goalWhen(simulation.goal, language, data.timezone) })}
                </strong>
              </p>
            ) : (
              <p className={styles.simLine}>
                {t('agentEditor.proactive.simAttempt', { attempt: simulation.attempt, max: PROACTIVE_MAX_ATTEMPTS })}
                {simulation.scheduledFor && ` · ${t('agentEditor.proactive.simScheduled', { at: formatDateTime(simulation.scheduledFor, language) })}`}
              </p>
            )}
            {simulation.purchaseLink && !simulation.goal && (
              <p className={styles.simLine}>
                <strong>{t('agentEditor.proactive.simLink.title')}</strong>{' '}
                {t(`agentEditor.proactive.simLink.${simulation.purchaseLink.source}`, {
                  detail: simulation.purchaseLink.detail ?? '',
                  when: formatDateTime(simulation.purchaseLink.at, language),
                })}{' '}
                {t('agentEditor.proactive.simLink.effect')}
              </p>
            )}
            {simulation.switchesOff.map((s) => (
              <p key={s} className={styles.simNote}>
                {ruleText(s)}
              </p>
            ))}
            {simulation.rule && !simulation.goal && (
              <p className={styles.simLine}>
                <strong>{t('agentEditor.proactive.simRule')}</strong> {ruleText(simulation.rule)}
              </p>
            )}
            {!!simulation.tools?.length && (
              <div className={styles.simTools}>
                <p className={styles.simLine}>
                  <Database size={14} aria-hidden="true" />
                  <strong>{t('agentEditor.proactive.tools.simTitle')}</strong>
                </p>
                <ul>
                  {simulation.tools.map((run, i) => (
                    <li key={i}>
                      <span>{toolName(run, t)}</span>
                      <span className={form.help}>{toolRunText(run, t)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {simulation.retry && (
              <dl className={styles.simDl}>
                <dt>{t('agentEditor.proactive.simBlocked')}</dt>
                <dd>{simulation.retry.blockedMessage}</dd>
                <dt>{t('agentEditor.proactive.simBlockedWhy')}</dt>
                <dd>{simulation.retry.blockedReason}</dd>
                {simulation.retry.secondMessage && (
                  <>
                    <dt>{t('agentEditor.proactive.simSecondBlocked')}</dt>
                    <dd>{simulation.retry.secondMessage}</dd>
                  </>
                )}
              </dl>
            )}
            {simulation.decision && simulation.rule !== 'too_similar' && (
              <dl className={styles.simDl}>
                <dt>should_send</dt>
                <dd>{String(simulation.decision.should_send)}</dd>
                <dt>reason</dt>
                <dd>{simulation.decision.reason}</dd>
                {simulation.template ? (
                  <>
                    <dt>{t('agentEditor.proactive.simTemplate')}</dt>
                    <dd>
                      <span className={styles.mono}>{simulation.template.name}</span>
                      <br />
                      {simulation.template.preview}
                    </dd>
                  </>
                ) : (
                  simulation.decision.message && (
                    <>
                      <dt>message</dt>
                      <dd>{simulation.decision.message}</dd>
                    </>
                  )
                )}
              </dl>
            )}
            <p className={form.help}>{t('agentEditor.proactive.simNothingSent')}</p>
          </div>
        )}
      </section>

      {/* Resultados (web-102) */}
      <ProactiveResults
        agentId={agentId}
        version={savedVersion}
        preload={preload ? (preload.results ?? null) : undefined}
        onApply={applySuggestion}
        notify={notify}
      />

      {/* Métricas */}
      <section className={form.section} aria-labelledby="proactive-metrics-title">
        <h2 id="proactive-metrics-title" className={form.sectionTitle}>
          {t('agentEditor.proactive.metricsTitle')}
        </h2>
        {metrics ? (
          <dl className={styles.metrics}>
            {metricsList(metrics).map((m) => (
              <div key={m.key} className={styles.metric}>
                <dt>{t(`agentEditor.proactive.metrics.${m.key}`)}</dt>
                <dd>{m.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className={form.help}>{t('agentEditor.proactive.metricsError')}</p>
        )}
      </section>
    </div>
  );
}
