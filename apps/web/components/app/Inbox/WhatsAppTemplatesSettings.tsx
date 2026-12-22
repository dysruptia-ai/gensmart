'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Lock, MessageSquareText, Plus, RefreshCw, Send, ShieldAlert, TriangleAlert } from 'lucide-react';
import { isSuggestedTemplateName } from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from './InboxButton';
import SuggestedTemplateCards from './SuggestedTemplateCards';
import TemplateDeleteDialog from './TemplateDeleteDialog';
import TemplateDetail from './TemplateDetail';
import TemplateEditor, { emptyDraft } from './TemplateEditor';
import TemplateNumberPicker from './TemplateNumberPicker';
import TemplatesMobileList from './TemplatesMobileList';
import TemplatesTable from './TemplatesTable';
import {
  META_BILLING_URL,
  exampleFor,
  settingsTemplates,
  templateLabel,
  type EditorDraft,
  type InboxTemplate,
  type SuggestedTemplateItem,
  type TemplateNumber,
  type TemplatesResponse,
} from './whatsappTemplates';
import settingsStyles from './InboxSettings.module.css';
import styles from './WhatsAppTemplates.module.css';

export interface WhatsAppTemplatesSettingsProps {
  isManager: boolean;
  /** El plan: en Solo no se responde en persona, así que tampoco se crean plantillas. null = cargando. */
  canTakeover: boolean | null;
  orgLanguage: string | null;
  orgName: string | null;
  myName: string | null;
  timeZone?: string;
  onToast: (text: string) => void;
}

type NumbersState = { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; numbers: TemplateNumber[] };
type ListState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'permission' }
  | { kind: 'ready'; data: TemplatesResponse };

type EditorState = { draft: EditorDraft; editing: InboxTemplate | null } | null;

const BASE = '/dashboard/conversations/settings?tab=whatsapp-templates';

/**
 * Ajustes de la bandeja › Plantillas de WhatsApp (web-48c, mockups Main, Estados y Movil): las del WABA
 * del número elegido, las sugeridas, y crear, corregir y borrar (owner y admin).
 */
export default function WhatsAppTemplatesSettings({
  isManager,
  canTakeover,
  orgLanguage,
  orgName,
  myName,
  timeZone,
  onToast,
}: WhatsAppTemplatesSettingsProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useSearchParams();
  const agentParam = params.get('agent');
  const templateParam = params.get('template');
  const suggestedParam = params.get('suggested');
  const canManage = isManager && canTakeover !== false;

  const [numbers, setNumbers] = useState<NumbersState>({ kind: 'loading' });
  const [list, setList] = useState<ListState>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [editor, setEditor] = useState<EditorState>(null);
  const [deleting, setDeleting] = useState<InboxTemplate | null>(null);
  const [sendingAll, setSendingAll] = useState(false);
  const [suggestedProblem, setSuggestedProblem] = useState<string | null>(null);

  const loadNumbers = useCallback(() => {
    setNumbers({ kind: 'loading' });
    api
      .get<{ numbers: TemplateNumber[] }>('/api/whatsapp/templates/numbers')
      .then((r) => setNumbers({ kind: 'ready', numbers: r.numbers }))
      .catch(() => setNumbers({ kind: 'failed' }));
  }, []);
  useEffect(() => {
    loadNumbers();
  }, [loadNumbers]);

  const allNumbers = numbers.kind === 'ready' ? numbers.numbers : [];
  const number = allNumbers.find((n) => n.agentId === agentParam) ?? allNumbers[0] ?? null;
  const agentId = number?.agentId ?? null;

  const setUrl = useCallback(
    (next: { agent?: string | null; template?: string | null }) => {
      const q = new URLSearchParams();
      const agent = next.agent === undefined ? agentParam : next.agent;
      const template = next.template === undefined ? templateParam : next.template;
      if (agent) q.set('agent', agent);
      if (template) q.set('template', template);
      const rest = q.toString();
      router.replace(rest ? `${BASE}&${rest}` : BASE, { scroll: false });
    },
    [agentParam, templateParam, router],
  );

  const load = useCallback(
    async (refresh: boolean) => {
      if (!agentId) return;
      if (refresh) setRefreshing(true);
      else setList({ kind: 'loading' });
      try {
        const data = await api.get<TemplatesResponse>(`/api/whatsapp/templates?agentId=${encodeURIComponent(agentId)}${refresh ? '&refresh=1' : ''}`);
        setList({ kind: 'ready', data });
      } catch (err) {
        setList(err instanceof ApiError && err.code === 'TEMPLATES_PERMISSION' ? { kind: 'permission' } : { kind: 'failed' });
      } finally {
        setRefreshing(false);
      }
    },
    [agentId],
  );
  useEffect(() => {
    void load(false);
  }, [load]);

  const data = list.kind === 'ready' ? list.data : null;
  const rows = useMemo(() => (data ? settingsTemplates(data.templates, orgLanguage) : []), [data, orgLanguage]);
  const suggested = data?.suggested ?? [];
  // web-104: el recordatorio con botones no va en «Enviar las sugeridas» (ya va el otro recordatorio de cita)
  const missing = suggested.filter((s) => !s.exists && s.key !== 'appointment_confirm');
  const detail = templateParam ? rows.find((r) => r.id === templateParam) ?? null : null;

  function upsert(tpl: InboxTemplate) {
    setList((prev) => {
      if (prev.kind !== 'ready') return prev;
      const others = prev.data.templates.filter((x) => x.id !== tpl.id);
      const templates = [...others, tpl];
      const suggestedNext = prev.data.suggested?.map((s) => (isSuggestedTemplateName(tpl.name, s) && s.language === tpl.language ? { ...s, exists: true } : s));
      return { kind: 'ready', data: { ...prev.data, templates, suggested: suggestedNext } };
    });
  }

  function openNew() {
    setEditor({ draft: emptyDraft(orgLanguage), editing: null });
  }

  function suggestedDraft(s: SuggestedTemplateItem): EditorDraft {
    const examples = { ...s.examples };
    // El agente y la empresa con los datos reales, si se saben
    for (const name of Object.keys(examples)) {
      const known = exampleFor(name, { myName, orgName });
      if (known && name !== 'nombre' && name !== 'first_name') examples[name] = known;
    }
    return {
      title: s.title,
      language: s.language,
      category: s.category,
      body: s.body,
      footer: '',
      examples,
      suggested: { name: s.name, title: s.title },
      ...(s.buttons?.length ? { buttons: s.buttons } : {}),
    };
  }

  function openSuggested(s: SuggestedTemplateItem) {
    setEditor({ draft: suggestedDraft(s), editing: null });
  }

  // web-104: «Crear plantilla de recordatorio» (editor del agente) llega con ?suggested=<clave>
  const linked = canManage && suggestedParam ? suggested.find((s) => s.key === suggestedParam && !s.exists) : undefined;
  const openEditor: EditorState = editor ?? (linked ? { draft: suggestedDraft(linked), editing: null } : null);
  function closeEditor() {
    setEditor(null);
    // setUrl deja solo el número y la plantilla: quita ?suggested
    if (suggestedParam) setUrl({});
  }

  function openFix(tpl: InboxTemplate) {
    const examples: Record<string, string> = {};
    for (const p of tpl.params) examples[p.name] = p.example;
    setUrl({ template: null });
    setEditor({
      draft: {
        title: templateLabel(tpl),
        language: tpl.language,
        category: tpl.category === 'MARKETING' ? 'MARKETING' : 'UTILITY',
        body: tpl.bodyText,
        footer: tpl.footer ?? '',
        examples,
        buttons: tpl.quickReplies ?? [],
      },
      editing: tpl,
    });
  }

  async function sendAllSuggested() {
    if (!agentId) return;
    setSendingAll(true);
    setSuggestedProblem(null);
    try {
      const r = await api.post<{ created: InboxTemplate[]; skipped: Array<{ key: string; reason: string; code?: string }> }>(
        '/api/whatsapp/templates/suggested',
        { agentId },
      );
      r.created.forEach(upsert);
      if (r.created.length) onToast(t('inbox.waTemplates.suggestedSent', { count: r.created.length }));
      const failed = r.skipped.filter((x) => x.reason === 'error');
      if (failed.length) {
        const names = failed.map((f) => suggested.find((s) => s.key === f.key)?.title ?? f.key).join(', ');
        setSuggestedProblem(
          failed.some((f) => f.code === 'TEMPLATE_CREATE_LIMIT')
            ? t('inbox.waTemplates.editor.limit')
            : t('inbox.waTemplates.suggestedFailed', { names }),
        );
      }
    } catch (err) {
      setSuggestedProblem(err instanceof ApiError && err.code === 'TEMPLATE_CREATE_LIMIT' ? t('inbox.waTemplates.editor.limit') : t('inbox.waTemplates.suggestedNone'));
    } finally {
      setSendingAll(false);
    }
  }

  // ── encabezado ──
  const header = (
    <div className={settingsStyles.cardHead}>
      <div>
        <h2 id="wat-title" className={settingsStyles.cardTitle}>
          {t('inbox.waTemplates.title')}
        </h2>
        <p className={settingsStyles.cardText}>{t('inbox.waTemplates.text')}</p>
      </div>
      {canManage && number && list.kind === 'ready' && rows.length > 0 && (
        <InboxButton variant="primary" icon={Plus} onClick={openNew} className={styles.newTop}>
          {t('inbox.waTemplates.new')}
        </InboxButton>
      )}
    </div>
  );

  const soloNotice = canTakeover === false && (
    <p className={settingsStyles.planNotice} role="status">
      <Lock size={16} aria-hidden="true" />
      <span>
        {t('inbox.waTemplates.solo')}{' '}
        <Link href="/dashboard/billing" className={settingsStyles.inlineLink}>
          {t('inbox.thread.soloLink')}
        </Link>
      </span>
    </p>
  );

  let content: React.ReactNode;
  if (numbers.kind === 'loading' || (number && list.kind === 'loading')) {
    content = (
      <div className={styles.skeleton} aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={styles.skRow} aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
        ))}
        <span className="gsSr">{t('inbox.waTemplates.loading')}</span>
      </div>
    );
  } else if (numbers.kind === 'failed' || list.kind === 'failed') {
    content = (
      <p className={styles.problem} role="alert">
        <TriangleAlert size={15} aria-hidden="true" />
        <span>{t('inbox.waTemplates.loadError')}</span>
        <InboxButton icon={RefreshCw} onClick={() => (numbers.kind === 'failed' ? loadNumbers() : void load(false))}>
          {t('inbox.retry')}
        </InboxButton>
      </p>
    );
  } else if (!number) {
    content = (
      <div className={styles.stateCard}>
        <span className={styles.stateIcon} aria-hidden="true">
          <MessageSquareText size={20} />
        </span>
        <h3>{t('inbox.waTemplates.noWhatsApp.title')}</h3>
        <p>{t('inbox.waTemplates.noWhatsApp.text')}</p>
        <Link href="/dashboard/agents" className={styles.linkButton}>
          {t('inbox.waTemplates.noWhatsApp.action')}
        </Link>
      </div>
    );
  } else {
    content = (
      <>
        <TemplateNumberPicker
          numbers={allNumbers}
          number={number}
          onPick={(id) => setUrl({ agent: id, template: null })}
          lastSyncedAt={data?.lastSyncedAt ?? null}
          refreshing={refreshing}
          onRefresh={list.kind === 'ready' ? () => void load(true) : undefined}
        />
        {data?.paymentWarning && (
          <p className={styles.paymentWarn} role="status">
            <TriangleAlert size={15} aria-hidden="true" />
            <span>
              {t(`inbox.waTemplates.payment.${data.paymentWarning}`)}{' '}
              <a href={META_BILLING_URL} target="_blank" rel="noopener noreferrer">
                {t('inbox.waTemplates.payment.action')}
              </a>
            </span>
          </p>
        )}
        {data?.stale && (
          <p className={styles.stale} role="status">
            {t('inbox.waTemplates.stale')}
          </p>
        )}
        {list.kind === 'permission' ? (
          <div className={`${styles.stateCard} ${styles.stateWarn}`} role="alert">
            <span className={styles.stateIcon} aria-hidden="true">
              <ShieldAlert size={20} />
            </span>
            <h3>{t('inbox.waTemplates.permission.title')}</h3>
            <p>{t('inbox.waTemplates.permission.text', { agent: number.agentName })}</p>
            {isManager ? (
              <Link href={`/dashboard/agents/${encodeURIComponent(number.agentId)}?tab=channels`} className={styles.linkButton}>
                {t('inbox.waTemplates.permission.action')}
              </Link>
            ) : (
              <p className={settingsStyles.help}>{t('inbox.waTemplates.permission.member')}</p>
            )}
          </div>
        ) : rows.length === 0 ? (
          canManage ? (
            <div className={styles.stateCard}>
              <span className={styles.stateIcon} aria-hidden="true">
                <MessageSquareText size={20} />
              </span>
              <h3>{t('inbox.waTemplates.empty.title')}</h3>
              <p>{t('inbox.waTemplates.empty.text')}</p>
              <span className={styles.stateActions}>
                {missing.length > 0 && (
                  <InboxButton variant="primary" icon={Send} onClick={() => void sendAllSuggested()} loading={sendingAll}>
                    {t('inbox.waTemplates.empty.sendAll', { count: missing.length })}
                  </InboxButton>
                )}
                <InboxButton icon={Plus} onClick={openNew}>
                  {t('inbox.waTemplates.new')}
                </InboxButton>
              </span>
              {missing.length > 0 && <p className={styles.stateFoot}>{missing.map((s) => s.title).join(' · ')}</p>}
              {suggestedProblem && (
                <p className={settingsStyles.error} role="alert">
                  {suggestedProblem}
                </p>
              )}
            </div>
          ) : (
            <p className={settingsStyles.empty}>{t('inbox.waTemplates.empty.member')}</p>
          )
        ) : (
          <>
            {!isManager && <p className={settingsStyles.help}>{t('inbox.waTemplates.member')}</p>}
            <TemplatesTable rows={rows} canManage={canManage} onView={(tpl) => setUrl({ template: tpl.id })} onDelete={setDeleting} />
            <TemplatesMobileList rows={rows} onView={(tpl) => setUrl({ template: tpl.id })} />
            {suggested.length > 0 && (
              <SuggestedTemplateCards suggested={suggested} canManage={canManage} onUse={openSuggested} />
            )}
          </>
        )}
      </>
    );
  }

  return (
    <section className={`${settingsStyles.card} ${settingsStyles.cardWide} ${styles.root}`} aria-labelledby="wat-title">
      {header}
      {soloNotice}
      {content}

      {canManage && number && list.kind === 'ready' && rows.length > 0 && (
        <div className={styles.fabBar}>
          <InboxButton variant="primary" icon={Plus} onClick={openNew}>
            {t('inbox.waTemplates.new')}
          </InboxButton>
        </div>
      )}

      {detail && (
        <TemplateDetail
          template={detail}
          canManage={canManage}
          timeZone={timeZone}
          onClose={() => setUrl({ template: null })}
          onFix={openFix}
          onDelete={(tpl) => {
            setUrl({ template: null });
            setDeleting(tpl);
          }}
        />
      )}

      {openEditor && number && (
        <TemplateEditor
          number={number}
          initial={openEditor.draft}
          editing={openEditor.editing}
          myName={myName}
          orgName={orgName}
          onClose={closeEditor}
          onSaved={(tpl) => {
            upsert(tpl);
            closeEditor();
            onToast(t('inbox.waTemplates.editor.sent', { title: templateLabel(tpl) }));
          }}
        />
      )}

      {deleting && (
        <TemplateDeleteDialog
          template={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={(tpl) => {
            setList((prev) =>
              prev.kind === 'ready'
                ? {
                    kind: 'ready',
                    data: {
                      ...prev.data,
                      templates: prev.data.templates.filter((x) => x.id !== tpl.id),
                      suggested: prev.data.suggested?.map((s) => (isSuggestedTemplateName(tpl.name, s) && s.language === tpl.language ? { ...s, exists: false } : s)),
                    },
                  }
                : prev,
            );
            setDeleting(null);
            onToast(t('inbox.waTemplates.deleteDialog.deleted', { name: templateLabel(tpl) }));
          }}
        />
      )}
    </section>
  );
}

