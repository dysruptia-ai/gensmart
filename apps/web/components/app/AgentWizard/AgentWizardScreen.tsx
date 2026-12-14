'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, Check, Rocket } from 'lucide-react';
import { HANDOFF_BUTTON_TEXT_MAX, planLimitsOf } from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import Notice from '../Notice/Notice';
import { useOrgInfo } from '../useOrgInfo';
import { useTabTitle } from '@/lib/tab-title';
import { planQuota } from '../Agents/agentsFormat';
import ChannelsTab from '../AgentEditor/channels/ChannelsTab';
import {
  agentPlan,
  handoffErrors as computeHandoffErrors,
  handoffPayload,
  handoffToForm,
  hasHandoffErrors,
  webConfigOf,
  type EditorAgent,
  type HandoffForm,
  type WebConfig,
  DEFAULT_AGENT_PROVIDER,
  DEFAULT_AGENT_MODEL,
} from '../AgentEditor/editorFormat';
import type { McpProvider } from '../AgentEditor/tools/McpFields';
import type { AgentTool } from '../AgentEditor/tools/toolFormat';
import { completeMcpOauth, isMcpOauthReturn, markWizardOauth, readMcpOauth } from '../AgentEditor/tools/mcpOauthReturn';
import TemplateStep, { SCRATCH } from './TemplateStep';
import IdentityStep, { type IdentityValue } from './IdentityStep';
import StoreStep, { storeConnected } from './StoreStep';
import KnowledgeStep from './KnowledgeStep';
import RulesStep, { type RulesValue } from './RulesStep';
import TestStep from './TestStep';
import WizardPreview from './WizardPreview';
import { templateLabel } from './templateLabel';
import {
  allowedStep,
  joinRules,
  promptLanguageFor,
  readStep,
  ruleGroup,
  RULE_SUGGESTIONS,
  RULES_ON_BY_DEFAULT,
  splitRules,
  stepsFor,
  storeProviderOf,
  STORES,
  templateChoiceValid,
  type TemplateLite,
  type WizardStep,
} from './wizardFormat';
import { anyProcessing, type KnowledgeSource } from '../Knowledge/knowledgeFormat';
import {
  composeFaq,
  composePrompt,
  FAQ_FILENAMES,
  faqFilename,
  incompleteFaq,
  parseFaq,
  parsePrompt,
  readSections,
  rewritePrompt,
  scratchBase,
  type FaqPair,
  type WizardLang,
} from './wizardPrompt';
import s from './AgentWizard.module.css';
import { analyticsSlug, track } from '@/lib/analytics';

const NEW = '/dashboard/agents/new';

/** Las mismas iniciales que calcula la API al crear (makeInitials). */
function initialsFor(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

type AgentLoad = 'idle' | 'loading' | 'ready' | 'notFound' | 'error';

interface KnowledgeFileLite {
  id: string;
  filename: string;
}

/**
 * Asistente «Crear agente» (web-53): Plantilla · Identidad · (Conectar tu tienda) · Conocimiento · Canales ·
 * Reglas · Probar y activar. El paso va en `?step=` y el borrador en `?agent=` desde que se crea (al terminar
 * Identidad); cada paso guarda al continuar. Objetivo, tono y reglas se escriben dentro del prompt.
 */
export default function AgentWizardScreen() {
  const router = useRouter();
  const pathname = usePathname() || NEW;
  const searchParams = useSearchParams();
  const { t, language } = useTranslation();
  const lang: WizardLang = language === 'en' ? 'en' : 'es';
  const { user, isSuspended } = useAuth();
  const org = useOrgInfo();
  useTabTitle(t('agentWizard.tabTitle'));
  const isAdmin = user?.role === 'owner' || user?.role === 'admin';

  const agentParam = searchParams.get('agent');
  // web-65: "Crear mi agente de demo" desde Socios: el asistente de siempre, que crea el agente de demo
  const demoParam = searchParams.get('partnerDemo') === '1';
  const templateParam = searchParams.get('template');
  const requestedStep = readStep(searchParams.get('step'));

  const [toast, setToast] = useState<ToastData | null>(null);
  const notify = useCallback((text: string) => setToast({ id: Date.now(), text }), []);

  // ── Plantillas y cuota ─────────────────────────────────────────────────────
  const [templates, setTemplates] = useState<TemplateLite[] | null>(null);
  const [templatesError, setTemplatesError] = useState(false);
  const loadTemplates = useCallback(() => {
    setTemplatesError(false);
    api
      .get<{ templates: TemplateLite[] }>('/api/agents/templates')
      .then((d) => setTemplates(d.templates))
      .catch(() => setTemplatesError(true));
  }, []);
  useEffect(() => loadTemplates(), [loadTemplates]);

  const [agentCount, setAgentCount] = useState<number | null>(null);
  useEffect(() => {
    if (agentParam) return;
    api
      .get<{ agents: Array<{ partnerDemoOf?: string | null }> }>('/api/agents?limit=100')
      // web-65: el agente de demo del socio no cuenta en el límite del plan
      .then((d) => setAgentCount(d.agents.filter((a) => !a.partnerDemoOf).length))
      .catch(() => setAgentCount(0)); // la API vuelve a comprobar el límite al crear
  }, [agentParam]);

  // ── Borrador ───────────────────────────────────────────────────────────────
  const [agent, setAgent] = useState<EditorAgent | null>(null);
  // web-65: el plan de este agente (el de demo tiene las funciones de Pro)
  const demoMode = demoParam || !!agent?.partnerDemoOf;
  const plan = agentPlan(org?.plan, demoMode ? { partnerDemoOf: agent?.partnerDemoOf ?? 'new' } : null);
  const createQuery = demoParam ? '?partnerDemo=1' : '';
  const [agentLoad, setAgentLoad] = useState<AgentLoad>(agentParam ? 'loading' : 'idle');
  const agentId = agent?.id ?? null;
  const [tplChoice, setTplChoice] = useState<string | null>(templateParam);
  const [identity, setIdentity] = useState<IdentityValue>({ name: '', goal: '', tone: 'friendly', aiBase: null });
  const [savedRules, setSavedRules] = useState<string[] | null>(null);
  const [rules, setRules] = useState<RulesValue | null>(null);
  const [handoff, setHandoff] = useState<HandoffForm | null>(null);
  const [channels, setChannels] = useState<string[]>([]);
  const [webConfig, setWebConfig] = useState<WebConfig>(webConfigOf(null));
  const webConfigSaved = useRef(JSON.stringify(webConfigOf(null)));

  const hydrate = useCallback((a: EditorAgent) => {
    setAgent(a);
    const sec = readSections(a.systemPrompt ?? '');
    setIdentity((cur) => ({ ...cur, name: a.name, goal: sec.goal ?? '', tone: sec.tone ?? 'friendly' }));
    setSavedRules(sec.rules ?? null);
    setTplChoice(a.templateId ?? SCRATCH);
    setChannels(a.channels ?? []);
    const wc = webConfigOf(a.webConfig);
    setWebConfig(wc);
    webConfigSaved.current = JSON.stringify(wc);
  }, []);

  const loadAgent = useCallback(
    async (id: string) => {
      setAgentLoad('loading');
      try {
        const d = await api.get<{ agent: EditorAgent }>(`/api/agents/${id}`);
        if (d.agent.status !== 'draft') {
          router.replace(`/dashboard/agents/${id}`);
          return;
        }
        hydrate(d.agent);
        setAgentLoad('ready');
      } catch (err) {
        setAgentLoad(err instanceof ApiError && (err.status === 404 || err.status === 400 || err.status === 403) ? 'notFound' : 'error');
      }
    },
    [hydrate, router]
  );
  useEffect(() => {
    if (agentParam && agentParam !== agent?.id) void loadAgent(agentParam);
    // solo cuando cambia el borrador de la URL
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentParam]);

  // ── Derivados ──────────────────────────────────────────────────────────────
  const template = useMemo(() => templates?.find((x) => x.id === tplChoice) ?? null, [templates, tplChoice]);
  // web-71c: objetivo, tono y reglas van en el idioma de la plantilla (o del bloque ya escrito), no en el de la interfaz
  const promptLang: WizardLang = promptLanguageFor(template, lang, agent?.systemPrompt ? readSections(agent.systemPrompt).lang : undefined);
  const storeId = storeProviderOf(template);
  const storeName = storeId ? (STORES[storeId] ?? storeId) : null;
  const steps = stepsFor(!!storeId);
  const step: WizardStep = allowedStep(requestedStep, { hasAgent: !!agent, hasStore: !!storeId });
  const stepIndex = steps.indexOf(step);
  const group = ruleGroup(template?.category, !!storeId);
  const suggestions = useMemo(
    () => Array.from({ length: RULE_SUGGESTIONS }, (_, i) => t(`agentWizard.rules.suggest.${group}.${i}`)),
    [group, t]
  );
  const parsed = agent ? parsePrompt(agent.systemPrompt ?? '') : null;
  const manualPrompt = !!parsed && !parsed.owned;

  // Reglas: las guardadas en el prompt o, la primera vez, las primeras sugerencias encendidas
  useEffect(() => {
    if (rules || (agentParam && !agent) || (tplChoice && tplChoice !== SCRATCH && !templates)) return;
    setRules(
      savedRules
        ? splitRules(savedRules, suggestions)
        : { on: suggestions.map((_, i) => i < RULES_ON_BY_DEFAULT), custom: [] }
    );
  }, [agent, agentParam, rules, savedRules, suggestions, templates, tplChoice]);

  // Traspaso: lo guardado o, si nunca se configuró, encendido con la persona que crea el agente
  useEffect(() => {
    if (!agent || !org || handoff) return;
    const form = handoffToForm(agent.handoffConfig);
    if (plan !== 'solo' && !agent.handoffConfigured && !form.enabled && form.contacts.length === 0) {
      form.enabled = true;
      form.contacts = [{ key: 'wz-1', name: (user?.name ?? '').slice(0, 60), phone: '', calendarIds: [] }];
    }
    setHandoff(form);
  }, [agent, handoff, org, plan, user?.name]);

  // `?template=` (cuestionario de bienvenida): el nombre por defecto es el de la plantilla
  const namedFor = useRef<string | null>(null);
  useEffect(() => {
    if (agent || !template || namedFor.current === template.id) return;
    namedFor.current = template.id;
    setIdentity((cur) => (cur.name.trim() ? cur : { ...cur, name: templateLabel(template, t) }));
  }, [agent, template, t]);

  const currentRules = (enabled: boolean): string[] | null => (enabled && rules ? joinRules(suggestions, rules.on, rules.custom) : null);
  const savedHandoffOn = plan !== 'solo' && !!agent?.handoffConfig?.enabled;

  // ── Fuentes, FAQ, herramientas y configuración ────────────────────────────
  // web-85: la lista (no solo el número) para mostrar qué fuentes hay en el paso Conocimiento
  const [sources, setSources] = useState<KnowledgeSource[] | null>(null);
  const sourcesCount = sources ? sources.length : null;
  const refreshSources = useCallback(() => {
    if (!agentId) return;
    api
      .get<{ sources: KnowledgeSource[] }>(`/api/knowledge?agentId=${encodeURIComponent(agentId)}`)
      .then((d) => setSources(d.sources))
      .catch(() => undefined);
  }, [agentId]);
  // Mientras alguna se procesa, el estado se vuelve a pedir (igual que en Conocimiento)
  const sourcesProcessing = !!sources && anyProcessing(sources);
  useEffect(() => {
    if (!sourcesProcessing || step !== 'knowledge') return;
    const id = setInterval(refreshSources, 4000);
    return () => clearInterval(id);
  }, [sourcesProcessing, step, refreshSources]);

  const [faq, setFaq] = useState<FaqPair[]>([]);
  const [faqFileId, setFaqFileId] = useState<string | null>(null);
  const faqSaved = useRef('');
  const [faqLoadFailed, setFaqLoadFailed] = useState(false);
  const [faqInvalid, setFaqInvalid] = useState<number[]>([]);
  const faqLoadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!agentId || faqLoadedFor.current === agentId) return;
    faqLoadedFor.current = agentId;
    refreshSources();
    void (async () => {
      try {
        const d = await api.get<{ files: KnowledgeFileLite[] }>(`/api/agents/${agentId}/knowledge`);
        const file = d.files.find((x) => (FAQ_FILENAMES as readonly string[]).includes(x.filename));
        if (!file) return;
        setFaqFileId(file.id);
        try {
          const txt = await api.get<{ text: string }>(`/api/agents/${agentId}/knowledge/${file.id}/text`);
          const pairs = parseFaq(txt.text);
          setFaq(pairs);
          faqSaved.current = composeFaq(pairs);
        } catch {
          setFaqLoadFailed(true);
        }
      } catch {
        // sin lista: la FAQ empieza vacía
      }
    })();
  }, [agentId, refreshSources]);

  const [tools, setTools] = useState<AgentTool[] | null>(null);
  const [providers, setProviders] = useState<McpProvider[] | null>(null);
  const loadTools = useCallback(() => {
    if (!agentId) return;
    api
      .get<{ tools: AgentTool[] }>(`/api/agents/${agentId}/tools`)
      .then((d) => setTools(d.tools))
      .catch(() => setTools([]));
  }, [agentId]);
  useEffect(() => {
    if (!agentId || !storeId) return;
    loadTools();
    api
      .get<{ providers: McpProvider[] }>(`/api/agents/${agentId}/tools/mcp/providers`)
      .then((d) => setProviders(d.providers ?? []))
      .catch(() => setProviders([]));
  }, [agentId, storeId, loadTools]);

  const [missingConfig, setMissingConfig] = useState<string[]>([]);
  useEffect(() => {
    if (!agentId || step !== 'test') return;
    refreshSources();
    if (storeId) loadTools();
    api
      .get<{ schema: { key: string; required: boolean }[]; values: Record<string, unknown> }>(`/api/agents/${agentId}/config-schema`)
      .then((d) => setMissingConfig(d.schema.filter((x) => x.required && (d.values[x.key] === undefined || d.values[x.key] === null || d.values[x.key] === '')).map((x) => x.key)))
      .catch(() => undefined);
  }, [agentId, loadTools, refreshSources, step, storeId]);

  // ── OAuth de la tienda: marca de regreso y resultado (?mcp_oauth=) ─────────
  useEffect(() => {
    if (step !== 'store' || !agentId) return;
    markWizardOauth(agentId);
    return () => markWizardOauth(null);
  }, [agentId, step]);

  const oauth = readMcpOauth(searchParams);
  const oauthHandled = useRef<string | null>(null);
  useEffect(() => {
    if (!isMcpOauthReturn(oauth) || !agentParam) return;
    const id = `${oauth.result}:${oauth.ticket ?? oauth.reason ?? ''}`;
    if (oauthHandled.current === id) return;
    oauthHandled.current = id;
    router.replace(`${NEW}?step=store&agent=${encodeURIComponent(agentParam)}`); // el ticket no queda en la URL
    void completeMcpOauth(agentParam, oauth, t).then(({ text }) => {
      notify(text);
      setTools(null);
      api
        .get<{ tools: AgentTool[] }>(`/api/agents/${agentParam}/tools`)
        .then((d) => setTools(d.tools))
        .catch(() => setTools([]));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- una vez por resultado (el ref lo protege)
  }, [oauth.result, oauth.ticket]);

  // ── Navegación ─────────────────────────────────────────────────────────────
  const urlFor = useCallback(
    (next: WizardStep, id: string | null = agentId) => {
      const q = new URLSearchParams();
      q.set('step', next);
      if (id) q.set('agent', id);
      else if (tplChoice) q.set('template', tplChoice);
      // web-65: hasta crearlo, el asistente sigue siendo el del agente de demo
      if (!id && demoParam) q.set('partnerDemo', '1');
      return `${pathname}?${q.toString()}`;
    },
    [agentId, demoParam, pathname, tplChoice]
  );

  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstStep = useRef(true);
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [step]);

  const [busy, setBusy] = useState(false);
  const [stepError, setStepError] = useState<React.ReactNode>(null);
  const [nameError, setNameError] = useState(false);
  const [showHandoffInvalid, setShowHandoffInvalid] = useState(false);
  useEffect(() => {
    setStepError(null);
    setShowHandoffInvalid(false);
    setFaqInvalid([]);
  }, [step]);

  const apiMessage = (err: unknown) => (err instanceof ApiError && err.status !== 0 ? err.message : t('agentWizard.errors.saveFailed'));
  const limitMessage = (
    <>
      {t('agentWizard.identity.planLimit')}{' '}
      <Link className={s.link} href="/dashboard/billing">
        {t('agentWizard.blocked.upgrade')}
      </Link>
    </>
  );

  async function putAgent(body: Record<string, unknown>): Promise<EditorAgent> {
    const res = await api.put<{ agent: EditorAgent }>(`/api/agents/${agentId}`, body);
    setAgent(res.agent);
    return res.agent;
  }

  /** Guarda el paso actual. Devuelve el id del borrador (o null si algo falló y hay que quedarse). */
  async function saveStep(): Promise<{ ok: boolean; id: string | null }> {
    switch (step) {
      case 'template':
        // web-85: sin elegir (o con una plantilla que ya no existe) se explica junto a «Continuar»
        if (agent ? !tplChoice : !templateChoiceValid(tplChoice, templates)) {
          setStepError(t('agentWizard.template.pick'));
          return { ok: false, id: null };
        }
        return { ok: true, id: agentId };
      case 'identity':
        return saveIdentity();
      case 'knowledge':
        return { ok: await saveFaq(), id: agentId };
      case 'channels':
        if (JSON.stringify(webConfig) !== webConfigSaved.current) {
          try {
            await putAgent({ webConfig });
            webConfigSaved.current = JSON.stringify(webConfig);
          } catch (err) {
            setStepError(apiMessage(err));
            return { ok: false, id: agentId };
          }
        }
        return { ok: true, id: agentId };
      case 'rules':
        return { ok: await saveRules(), id: agentId };
      default:
        return { ok: true, id: agentId };
    }
  }

  async function saveIdentity(): Promise<{ ok: boolean; id: string | null }> {
    const name = identity.name.trim();
    if (!name) {
      setNameError(true);
      return { ok: false, id: agentId };
    }
    setNameError(false);
    const sections = { goal: identity.goal, tone: identity.tone, rules: currentRules(savedHandoffOn) };
    try {
      if (!agent) {
        let created: EditorAgent;
        if (tplChoice && tplChoice !== SCRATCH) {
          const res = await api.post<{ agent: EditorAgent }>(`/api/agents/from-template/${encodeURIComponent(tplChoice)}${createQuery}`, {});
          const fromTpl = res.agent;
          const upd = await api.put<{ agent: EditorAgent }>(`/api/agents/${fromTpl.id}`, {
            name,
            avatarInitials: initialsFor(name),
            systemPrompt: composePrompt(fromTpl.systemPrompt ?? '', promptLang, sections),
          });
          created = upd.agent;
        } else {
          const base = identity.aiBase ?? scratchBase(lang, name);
          const res = await api.post<{ agent: EditorAgent }>(`/api/agents${createQuery}`, {
            name,
            systemPrompt: composePrompt(base, lang, sections),
            // web-76c: Claude Haiku 5.5 por defecto en todos los planes
            llmProvider: DEFAULT_AGENT_PROVIDER,
            llmModel: DEFAULT_AGENT_MODEL,
          });
          created = res.agent;
        }
        // web-67: solo el primero (sin contar el de demo del socio). `template`: nombre de la plantilla, en slug
        if (agentCount === 0 && !demoParam) {
          const tpl = tplChoice && tplChoice !== SCRATCH ? templates?.find((x) => x.id === tplChoice) : undefined;
          track('agent_created', tpl ? { template: analyticsSlug(tpl.name) } : {});
        }
        hydrate(created);
        setAgentLoad('ready');
        notify(t('agentWizard.toasts.created'));
        // Atrás vuelve a Identidad del mismo borrador (no crea otro)
        router.replace(urlFor('identity', created.id), { scroll: false });
        return { ok: true, id: created.id };
      }
      const body: Record<string, unknown> = {};
      if (name !== agent.name) {
        body['name'] = name;
        body['avatarInitials'] = initialsFor(name);
      }
      if (parsed?.owned) {
        const base = template || !identity.aiBase ? parsed.base : identity.aiBase;
        const next = composePrompt(base, promptLang, sections);
        if (next !== agent.systemPrompt) body['systemPrompt'] = next;
      }
      if (Object.keys(body).length > 0) await putAgent(body);
      return { ok: true, id: agent.id };
    } catch (err) {
      setStepError(err instanceof ApiError && err.code === 'PLAN_LIMIT_REACHED' ? limitMessage : apiMessage(err));
      return { ok: false, id: agentId };
    }
  }

  async function saveFaq(): Promise<boolean> {
    if (!agentId) return true;
    const invalid = incompleteFaq(faq);
    if (invalid.length > 0) {
      setFaqInvalid(invalid);
      return false;
    }
    setFaqInvalid([]);
    const md = composeFaq(faq);
    if (md === faqSaved.current && !faqLoadFailed) return true;
    try {
      if (faqFileId) {
        await api.delete(`/api/agents/${agentId}/knowledge/${faqFileId}`);
        setFaqFileId(null);
      }
      if (md) {
        const fd = new FormData();
        fd.append('file', new File([md], faqFilename(lang), { type: 'text/markdown' }));
        const res = await api.upload<{ file: { id: string } }>(`/api/agents/${agentId}/knowledge`, fd);
        setFaqFileId(res.file.id);
        notify(t('agentWizard.knowledge.faqSaved'));
      }
      faqSaved.current = md;
      setFaqLoadFailed(false);
      refreshSources();
      return true;
    } catch (err) {
      setStepError(err instanceof ApiError && err.status !== 0 ? err.message : t('agentWizard.knowledge.faqFailed'));
      refreshSources();
      return false;
    }
  }

  const handoffForm = handoff;
  const [visited, setVisited] = useState<Set<WizardStep>>(() => new Set());
  const hErrors = useMemo(() => (handoff ? computeHandoffErrors(handoff, HANDOFF_BUTTON_TEXT_MAX) : { contacts: {} }), [handoff]);

  async function saveRules(override?: HandoffForm): Promise<boolean> {
    const handoff = override ?? handoffForm;
    if (!agent || plan === 'solo' || !handoff) return true;
    const body: Record<string, unknown> = {};
    const stored = handoffToForm(agent.handoffConfig);
    if (handoff.enabled) {
      if (hasHandoffErrors(hErrors)) {
        setShowHandoffInvalid(true);
        return false;
      }
      if (JSON.stringify(handoffPayload(handoff)) !== JSON.stringify(handoffPayload(stored))) body['handoffConfig'] = handoffPayload(handoff);
    } else if (stored.enabled || !agent.handoffConfigured) {
      // web-53b: queda guardado «apagado» (sin contactos) para respetarlo al volver
      body['handoffConfig'] = { enabled: false };
    }
    if (parsed?.owned) {
      const next = rewritePrompt(agent.systemPrompt, promptLang, { goal: identity.goal, tone: identity.tone, rules: currentRules(handoff.enabled) });
      if (next && next !== agent.systemPrompt) body['systemPrompt'] = next;
    }
    if (Object.keys(body).length === 0) return true;
    try {
      const saved = await putAgent(body);
      setHandoff(handoffToForm(saved.handoffConfig));
      if (handoff.enabled) setSavedRules(currentRules(true));
      return true;
    } catch (err) {
      setStepError(err instanceof ApiError && err.code === 'PLAN_LIMIT' ? t('agents.editor.handoff.planLimit') : apiMessage(err));
      return false;
    }
  }

  async function goTo(target: WizardStep) {
    if (busy) return;
    const targetIndex = steps.indexOf(target);
    // Volver no guarda (lo escrito sigue en memoria); avanzar guarda el paso actual
    if (targetIndex <= stepIndex) {
      router.push(urlFor(target), { scroll: false });
      return;
    }
    setBusy(true);
    try {
      const { ok, id } = await saveStep();
      if (!ok) return;
      setVisited((v) => new Set(v).add(step));
      router.push(urlFor(target, id), { scroll: false });
    } finally {
      setBusy(false);
    }
  }

  const next = () => {
    const target = steps[stepIndex + 1];
    if (target) void goTo(target);
  };

  /** «Lo configuro después» (Reglas): apaga el traspaso, lo guarda así y sigue. */
  async function handoffLater() {
    if (!handoffForm || busy) return;
    const off = { ...handoffForm, enabled: false };
    setHandoff(off);
    setShowHandoffInvalid(false);
    setBusy(true);
    try {
      if (!(await saveRules(off))) return;
      setVisited((v) => new Set(v).add('rules'));
      const target = steps[stepIndex + 1];
      if (target) router.push(urlFor(target), { scroll: false });
    } finally {
      setBusy(false);
    }
  }

  const [activating, setActivating] = useState(false);
  async function activate() {
    if (!agentId) return;
    setActivating(true);
    setStepError(null);
    try {
      await api.post(`/api/agents/${agentId}/publish`, {});
      markWizardOauth(null);
      router.push(`/dashboard/agents/${agentId}?published=1`);
    } catch (err) {
      const keys = err instanceof ApiError ? (err.details as { missing_keys?: unknown } | undefined)?.missing_keys : undefined;
      if (err instanceof ApiError && err.code === 'config_variables_required_missing' && Array.isArray(keys)) setMissingConfig(keys.map(String));
      else setStepError(err instanceof ApiError && err.status !== 0 ? err.message : t('agentWizard.test.activateFailed'));
      setActivating(false);
    }
  }

  // ── Estados que no dejan empezar ───────────────────────────────────────────
  const tw = (k: string, v?: Record<string, string | number>) => t(`agentWizard.${k}`, v);
  // web-65: el agente de demo no cuenta en el límite de agentes del plan
  const quota = planQuota(agentCount ?? 0, org && !demoMode ? planLimitsOf(org.plan).agents : null);
  const blockedReason: React.ReactNode =
    user && !isAdmin
      ? tw('blocked.member')
      : isSuspended
        ? tw('blocked.suspended')
        : !agentParam && !agent && org && agentCount !== null && quota.full
          ? tw('blocked.limit', { limit: quota.limit ?? 0 })
          : null;

  const header = (
    <header className={s.top}>
      <h1>{tw('title')}</h1>
      <p>{steps.length === 7 ? tw('subtitle7') : tw('subtitle6')}</p>
    </header>
  );

  if (blockedReason) {
    return (
      <div className={s.screen}>
        {header}
        <div className={s.stateBox} role="alert">
          <AlertCircle size={22} aria-hidden="true" />
          <p>{blockedReason}</p>
          <span className={s.stateActions}>
            {quota.full && isAdmin && !isSuspended && (
              <Link className={s.link} href="/dashboard/billing">
                {tw('blocked.upgrade')}
              </Link>
            )}
            <Link className={s.link} href="/dashboard/agents">
              {tw('blocked.back')}
            </Link>
          </span>
        </div>
      </div>
    );
  }

  if (agentLoad === 'notFound' || agentLoad === 'error') {
    return (
      <div className={s.screen}>
        {header}
        <div className={s.stateBox} role="alert">
          <AlertCircle size={22} aria-hidden="true" />
          <p>{agentLoad === 'notFound' ? tw('errors.notFound') : tw('errors.load')}</p>
          <span className={s.stateActions}>
            {agentLoad === 'error' && agentParam && <InboxButton onClick={() => void loadAgent(agentParam)}>{tw('errors.retry')}</InboxButton>}
            <Link className={s.link} href="/dashboard/agents">
              {tw('errors.back')}
            </Link>
          </span>
        </div>
      </div>
    );
  }

  const loading = !user || !org || agentLoad === 'loading' || (!templates && !templatesError);
  if (loading) {
    return (
      <div className={s.screen} aria-busy="true">
        {header}
        <span className="gsSr" role="status">
          {tw('loading')}
        </span>
        <div className={s.body}>
          <div className={s.main}>
            <span className={`${s.sk} ${s.skTitle}`} />
            <span className={`${s.sk} ${s.skLine}`} />
            <span className={`${s.sk} ${s.skArea}`} />
          </div>
        </div>
      </div>
    );
  }

  if (templatesError && !templates) {
    return (
      <div className={s.screen}>
        {header}
        <div className={s.stateBox} role="alert">
          <AlertCircle size={22} aria-hidden="true" />
          <p>{tw('errors.templates')}</p>
          <InboxButton onClick={loadTemplates}>{tw('errors.retry')}</InboxButton>
        </div>
      </div>
    );
  }

  const stepName = (x: WizardStep) => tw(`steps.${x}`);
  const readOnly = !isAdmin || isSuspended;
  const templateName = template ? templateLabel(template, t) : null;
  // web-53b: el número solo con el traspaso activo y guardado (en Solo, nunca)
  const reasons = savedHandoffOn
    ? (savedRules ?? (rules ? joinRules(suggestions, rules.on, rules.custom) : [])).length + 1
    : null;
  const isDone = (x: WizardStep): boolean => {
    switch (x) {
      case 'template':
      case 'identity':
        return !!agent;
      case 'store':
        return storeConnected(tools, storeId ?? '') || visited.has('store');
      case 'knowledge':
        return (sourcesCount ?? 0) > 0 || visited.has('knowledge');
      case 'channels':
        return channels.length > 0 || visited.has('channels');
      case 'rules':
        return !!agent?.handoffConfigured || visited.has('rules');
      default:
        return false;
    }
  };
  const headingText = step === 'store' && storeName ? tw('store.heading', { store: storeName }) : tw(`${step}.heading`);
  const introText = step === 'rules' && plan === 'solo' ? null : tw(`${step}.intro`);
  const faqEmpty = composeFaq(faq) === '';

  return (
    <div className={s.screen}>
      <header className={s.top}>
        <h1>{tw('title')}</h1>
        <p>{steps.length === 7 ? tw('subtitle7') : tw('subtitle6')}</p>
        <ol className={s.steps} aria-label={tw('stepsLabel')}>
          {steps.map((x, i) => {
            const reachable = i <= stepIndex || (!!agent && x !== 'template') || (x === 'identity' && !!tplChoice);
            return (
              <li key={x} className={i !== stepIndex && isDone(x) ? s.done : undefined}>
                <button
                  type="button"
                  className={s.stepBtn}
                  aria-current={i === stepIndex ? 'step' : undefined}
                  disabled={!reachable || busy}
                  onClick={() => void goTo(x)}
                >
                  <span className={s.stepNum} aria-hidden="true">
                    {i !== stepIndex && isDone(x) ? <Check size={12} /> : i + 1}
                  </span>
                  <span>{stepName(x)}</span>
                  {i !== stepIndex && isDone(x) && <span className="gsSr">({tw('stepDone')})</span>}
                </button>
              </li>
            );
          })}
        </ol>
        <p className={s.stepCompact} aria-hidden="true">
          {tw('stepOf', { n: stepIndex + 1, total: steps.length })} · {stepName(step)}
        </p>
      </header>

      <div className={s.body}>
        <section className={s.main} aria-labelledby="wz-heading">
          <h2 id="wz-heading" ref={headingRef} tabIndex={-1} className={s.heading}>
            <span className="gsSr">{tw('stepOf', { n: stepIndex + 1, total: steps.length })}: </span>
            {headingText}
          </h2>
          {introText && <p className={s.intro}>{introText}</p>}

          {step === 'template' && templates && (
            <TemplateStep
              templates={templates}
              language={lang}
              value={tplChoice}
              locked={!!agent}
              onChange={(id) => {
                setTplChoice(id);
                setStepError(null);
                setRules(null); // las sugerencias dependen de la plantilla
                setSavedRules(null);
                const tpl = templates.find((x) => x.id === id);
                setIdentity((cur) => ({ ...cur, aiBase: null, name: tpl ? templateLabel(tpl, t) : '' }));
                router.replace(`${pathname}?step=template&template=${encodeURIComponent(id)}${demoParam ? '&partnerDemo=1' : ''}`, { scroll: false });
              }}
            />
          )}

          {step === 'identity' && (
            <IdentityStep
              value={identity}
              onChange={(p) => setIdentity((cur) => ({ ...cur, ...p }))}
              exampleGroup={group}
              canUseAi={tplChoice === SCRATCH && !manualPrompt}
              manualPrompt={manualPrompt}
              nameError={nameError}
              error={null}
            />
          )}

          {step === 'store' && agent && storeId && storeName && (
            <StoreStep
              agentId={agent.id}
              agentName={agent.name}
              plan={plan}
              storeName={storeName}
              providerId={storeId}
              providers={providers}
              tools={tools}
              readOnly={readOnly}
              notify={notify}
              onToolSaved={(tool) => setTools((prev) => (prev ? (prev.some((x) => x.id === tool.id) ? prev.map((x) => (x.id === tool.id ? tool : x)) : [...prev, tool]) : [tool]))}
              onSkip={next}
            />
          )}

          {step === 'knowledge' && agent && (
            <KnowledgeStep
              agentId={agent.id}
              agentName={agent.name}
              plan={plan}
              readOnly={readOnly}
              notify={notify}
              sourcesCount={sourcesCount}
              sources={sources}
              onSourcesChanged={refreshSources}
              faq={faq}
              onFaqChange={(pairs) => {
                setFaq(pairs);
                setFaqInvalid([]);
              }}
              faqInvalid={faqInvalid}
              faqLoadFailed={faqLoadFailed}
            />
          )}

          {step === 'channels' && agent && (
            <ChannelsTab
              agentId={agent.id}
              readOnly={readOnly}
              channels={channels}
              onToggle={(ch) => {
                const prev = channels;
                const nextChannels = prev.includes(ch) ? prev.filter((c) => c !== ch) : [...prev, ch];
                setChannels(nextChannels);
                // Se guarda al momento, como en el editor
                api.put(`/api/agents/${agent.id}`, { channels: nextChannels }).catch(() => {
                  setChannels(prev);
                  notify(t('agents.editor.channelFailed'));
                });
              }}
              onChannelsChange={setChannels}
              webConfig={webConfig}
              onWebConfigChange={setWebConfig}
              notify={notify}
            />
          )}

          {step === 'rules' && agent && handoff && rules && (
            <RulesStep
              plan={plan}
              handoff={handoff}
              onHandoffChange={setHandoff}
              onLater={() => void handoffLater()}
              busy={busy}
              handoffErrors={hErrors}
              showInvalid={showHandoffInvalid}
              suggestions={suggestions}
              value={rules}
              onChange={setRules}
              readOnly={readOnly}
            />
          )}

          {step === 'test' && agent && (
            <TestStep
              agent={agent}
              hasGoal={!!identity.goal.trim()}
              sourcesCount={sourcesCount}
              channels={channels}
              store={storeName && storeId ? { name: storeName, connected: storeConnected(tools, storeId) } : null}
              missingConfig={missingConfig}
            />
          )}

          {stepError && <Notice kind="error">{stepError}</Notice>}

          <div className={s.foot}>
            {stepIndex > 0 ? (
              <InboxButton disabled={busy || activating} onClick={() => void goTo(steps[stepIndex - 1]!)}>
                {tw('nav.back')}
              </InboxButton>
            ) : (
              <span />
            )}
            <span className={s.footRight}>
              {step === 'test' ? (
                <>
                  <InboxButton disabled={activating} onClick={() => router.push('/dashboard/agents')}>
                    {tw('nav.saveExit')}
                  </InboxButton>
                  <InboxButton
                    variant="primary"
                    icon={Rocket}
                    loading={activating}
                    disabled={readOnly || missingConfig.length > 0}
                    onClick={() => void activate()}
                  >
                    {tw('nav.activate')}
                  </InboxButton>
                </>
              ) : (
                <InboxButton variant="primary" loading={busy} disabled={readOnly && step !== 'template'} onClick={next}>
                  {step === 'knowledge' && sourcesCount === 0 && faqEmpty ? tw('nav.later') : tw('nav.next')}
                </InboxButton>
              )}
            </span>
          </div>
        </section>

        <WizardPreview
          name={identity.name}
          templateName={tplChoice === SCRATCH ? null : templateName}
          tone={identity.tone}
          channels={channels}
          sourcesCount={agent ? sourcesCount : null}
          reasons={reasons}
        />
      </div>

      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
