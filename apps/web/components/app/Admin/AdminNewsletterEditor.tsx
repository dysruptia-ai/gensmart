'use client';

import React, { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, RefreshCw, Send, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useToast } from '@/components/ui/Toast';
import Spinner from '@/components/ui/Spinner';
import PageHeader from '@/components/app/PageHeader/PageHeader';
import AppButton from '@/components/app/AppButton/AppButton';
import InboxDialog from '@/components/app/Inbox/InboxDialog';
import { CAMPAIGN_STATUS_KEY, CAMPAIGN_STATUS_TONE, type Campaign } from './AdminNewsletterCampaigns';
import { formatNumber } from './adminFormat';
import {
  EMPTY_FORM,
  NL_LANGS,
  campaignRequests,
  missingCardLangs,
  readyLangs,
  selectedPost,
  snapshotOutdated,
  withArticle,
  type BlogPostOption,
  type CampaignForm,
  type NlLang,
} from './newsletterFormat';
import styles from './Admin.module.css';
import nl from './AdminNewsletter.module.css';

interface Recipients {
  ready: NlLang[];
  byLanguage: Record<NlLang, number>;
  skipped: NlLang[];
}

interface Preview {
  subject: string;
  html: string;
}

const FIELDS: Record<NlLang, { subject: 'subjectEs' | 'subjectEn'; body: 'bodyEs' | 'bodyEn' }> = {
  es: { subject: 'subjectEs', body: 'bodyEs' },
  en: { subject: 'subjectEn', body: 'bodyEn' },
};

function formOf(c: Campaign): CampaignForm {
  return {
    subjectEs: c.subjectEs, bodyEs: c.bodyEs, subjectEn: c.subjectEn, bodyEn: c.bodyEn,
    postSlugEs: c.postSlugEs, postSlugEn: c.postSlugEn, postCardEs: c.postCardEs, postCardEn: c.postCardEn,
  };
}

/** Editor de una campaña (web-63): ES y EN en pestañas, artículo opcional, vista previa real, prueba y envío. */
/**
 * `id` null = campaña nueva: no hay fila hasta el primer "Guardar", que la crea (POST) y cambia la URL a
 * la de la campaña sin volver a montar el editor (así no se pierde un diálogo abierto).
 */
export default function AdminNewsletterEditor({ id: initialId, posts }: { id: string | null; posts: BlogPostOption[] }) {
  const { t, language } = useTranslation();
  const { user } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const k = (key: string, vars?: Record<string, string>) => t(`admin.newsletter.editor.${key}`, vars);
  const n = (v: number) => formatNumber(v, language);
  const langName = (l: NlLang) => k(l === 'es' ? 'langNameEs' : 'langNameEn');

  const [id, setId] = useState<string | null>(initialId);
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [form, setForm] = useState<CampaignForm>(EMPTY_FORM);
  const [dirty, setDirty] = useState(false);
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'missing'>(initialId ? 'loading' : 'ready');
  const [tab, setTab] = useState<NlLang>('es');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewState, setPreviewState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'send' | 'delete' | 'recipients'>('');
  const [recipients, setRecipients] = useState<Recipients | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const sendBtnRef = useRef<HTMLButtonElement>(null);
  const deleteBtnRef = useRef<HTMLButtonElement>(null);
  const tabRefs = useRef<Record<NlLang, HTMLButtonElement | null>>({ es: null, en: null });
  const sendTextId = useId();
  const deleteTextId = useId();
  const subjectId = useId();
  const bodyId = useId();
  const bodyHelpId = useId();
  const articleId = useId();

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const r = await api.get<{ campaign: Campaign }>(`/api/admin/newsletter/campaigns/${id}`);
      setCampaign(r.campaign);
      setForm(formOf(r.campaign));
      setDirty(false);
      setState('ready');
    } catch (err) {
      setState((err as { status?: number }).status === 404 ? 'missing' : 'error');
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Mientras se envía, el avance se refresca solo
  useEffect(() => {
    if (campaign?.status !== 'sending') return;
    const timer = setInterval(() => void load(), 4000);
    return () => clearInterval(timer);
  }, [campaign?.status, load]);

  const status = campaign?.status ?? 'draft';
  const locked = status !== 'draft';
  const post = selectedPost(form, posts);
  const missing = missingCardLangs(post);
  const ready = readyLangs(form);

  // Vista previa con el layout real (la arma la API), con una pausa corta mientras se escribe
  useEffect(() => {
    if (state !== 'ready') return;
    const f = FIELDS[tab];
    if (!form[f.subject].trim() || !form[f.body].trim()) {
      setPreview(null);
      setPreviewState('idle');
      return;
    }
    let cancelled = false;
    setPreviewState('loading');
    const timer = setTimeout(() => {
      api
        .post<Preview>(campaignRequests(id).preview(tab), form)
        .then((p) => {
          if (cancelled) return;
          setPreview(p);
          setPreviewState('idle');
        })
        .catch(() => {
          if (!cancelled) setPreviewState('error');
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [form, tab, id, state]);

  function update(patch: Partial<CampaignForm>) {
    setForm((f) => ({ ...f, ...patch }));
    setDirty(true);
  }

  /** Guarda (o crea, si es nueva) y devuelve el id de la campaña; null si falló. */
  async function save(quiet = false): Promise<string | null> {
    if (locked) return id;
    setBusy('save');
    try {
      const req = campaignRequests(id).save;
      const r =
        req.method === 'post'
          ? await api.post<{ campaign: Campaign }>(req.path, form)
          : await api.put<{ campaign: Campaign }>(req.path, form);
      setCampaign(r.campaign);
      setDirty(false);
      if (!id) {
        setId(r.campaign.id);
        window.history.replaceState(null, '', `/admin/newsletter/campaigns/${r.campaign.id}`);
      }
      if (!quiet) toast.success(k('saved'));
      return r.campaign.id;
    } catch {
      toast.error(k('saveError'));
      return null;
    } finally {
      setBusy('');
    }
  }

  async function handleTest() {
    if (ready.length === 0) {
      toast.warning(k('testEmpty'));
      return;
    }
    const cid = dirty || !id ? await save(true) : id;
    if (!cid) return;
    setBusy('test');
    try {
      const r = await api.post<{ to: string }>(`/api/admin/newsletter/campaigns/${cid}/test`);
      toast.success(k('testDone', { email: r.to }));
    } catch {
      toast.error(k('testError'));
    } finally {
      setBusy('');
    }
  }

  async function openSend() {
    const cid = dirty || !id ? await save(true) : id;
    if (!cid) return;
    setBusy('recipients');
    try {
      setRecipients(await api.get<Recipients>(`/api/admin/newsletter/campaigns/${cid}/recipients`));
    } catch {
      toast.error(k('sendError'));
    } finally {
      setBusy('');
    }
  }

  async function handleSend() {
    setBusy('send');
    try {
      await api.post(`/api/admin/newsletter/campaigns/${id}/send`);
      toast.success(k('sendStarted'));
      setRecipients(null);
      await load();
    } catch {
      toast.error(k('sendError'));
    } finally {
      setBusy('');
    }
  }

  async function handleDelete() {
    setBusy('delete');
    try {
      await api.delete(`/api/admin/newsletter/campaigns/${id}`);
      router.push('/admin/newsletter/campaigns');
    } catch {
      toast.error(k('deleteError'));
      setBusy('');
    }
  }

  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const i = NL_LANGS.indexOf(tab);
    const next =
      e.key === 'Home' ? NL_LANGS[0]! : e.key === 'End' ? NL_LANGS[NL_LANGS.length - 1]! : NL_LANGS[(i + (e.key === 'ArrowRight' ? 1 : NL_LANGS.length - 1)) % NL_LANGS.length]!;
    setTab(next);
    tabRefs.current[next]?.focus();
  }

  const back = (
    <Link href="/admin/newsletter/campaigns" className={styles.backLink}>
      <ArrowLeft size={15} aria-hidden="true" />
      {k('back')}
    </Link>
  );

  if (state === 'loading') {
    return (
      <div className={styles.center}>
        <Spinner size="lg" />
      </div>
    );
  }
  if (state !== 'ready' || (id && !campaign)) {
    return (
      <div className={styles.body}>
        {back}
        <div className={styles.empty} role="alert">
          <p>{state === 'missing' ? k('notFound') : t('admin.common.loadError')}</p>
          {state === 'error' && (
            <AppButton size="sm" variant="secondary" onClick={() => void load()}>
              {t('admin.common.retry')}
            </AppButton>
          )}
        </div>
      </div>
    );
  }

  const f = FIELDS[tab];
  const title = form.subjectEs.trim() || form.subjectEn.trim() || k('titleNew');
  const statusLabel = t(`admin.newsletter.camps.${CAMPAIGN_STATUS_KEY[status]}`);
  const sendSentence = (r: Recipients) => {
    const es = n(r.byLanguage.es);
    const en = n(r.byLanguage.en);
    if (r.ready.includes('es') && r.ready.includes('en')) return k('sendTo', { es, en });
    return r.ready.includes('es') ? k('sendToEs', { es }) : k('sendToEn', { en });
  };
  const recipientsTotal = recipients ? recipients.byLanguage.es + recipients.byLanguage.en : 0;

  return (
    <>
      <PageHeader title={title} subtitle={statusLabel} />
      <div className={styles.body}>
        {back}
        {locked && campaign && (
          <p className={styles.note} role="status">
            <span className={`${styles.pill} ${styles[CAMPAIGN_STATUS_TONE[campaign.status]] ?? ''}`}>{statusLabel}</span>{' '}
            {k('locked')}{' '}
            {t('admin.newsletter.camps.counts', { sent: n(campaign.sent), failed: n(campaign.failed) })}
          </p>
        )}

        <div className={nl.editor}>
          <section className={styles.card} aria-labelledby={`${subjectId}-tabs`}>
            <div className={nl.tabs} role="tablist" aria-label={k('langTabs')} id={`${subjectId}-tabs`} onKeyDown={onTabKey}>
              {NL_LANGS.map((l) => (
                <button
                  key={l}
                  ref={(el) => {
                    tabRefs.current[l] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`${subjectId}-tab-${l}`}
                  aria-selected={tab === l}
                  aria-controls={`${subjectId}-panel`}
                  tabIndex={tab === l ? 0 : -1}
                  className={nl.tab}
                  onClick={() => setTab(l)}
                >
                  {k(l === 'es' ? 'tabEs' : 'tabEn')}
                  {ready.includes(l) && <span className={nl.tabDot} aria-hidden="true" />}
                </button>
              ))}
            </div>
            <div role="tabpanel" id={`${subjectId}-panel`} aria-labelledby={`${subjectId}-tab-${tab}`}>
              <div className={nl.fieldGap}>
                <label className={styles.field} htmlFor={subjectId}>
                  {k('subject')}
                </label>
                <input
                  id={subjectId}
                  className={styles.input}
                  value={form[f.subject]}
                  maxLength={200}
                  disabled={locked}
                  onChange={(e) => update({ [f.subject]: e.target.value } as Partial<CampaignForm>)}
                />
              </div>
              <div className={nl.fieldGap}>
                <label className={styles.field} htmlFor={bodyId}>
                  {k('body')}
                </label>
                <textarea
                  id={bodyId}
                  className={nl.textarea}
                  value={form[f.body]}
                  maxLength={20000}
                  disabled={locked}
                  aria-describedby={bodyHelpId}
                  onChange={(e) => update({ [f.body]: e.target.value } as Partial<CampaignForm>)}
                />
                <p id={bodyHelpId} className={styles.fieldHelp}>
                  {k('bodyHelp')}
                </p>
              </div>
              {!ready.includes(tab) && <p className={styles.warnBox}>{k('emptyLang')}</p>}
            </div>

            <div className={nl.fieldGap}>
              <label className={styles.field} htmlFor={articleId}>
                {k('article')}
              </label>
              <select
                id={articleId}
                className={styles.select}
                value={post?.id ?? ''}
                disabled={locked}
                onChange={(e) => {
                  const next = posts.find((p) => p.id === e.target.value) ?? null;
                  setForm((cur) => withArticle(cur, next));
                  setDirty(true);
                }}
              >
                <option value="">{k('noArticle')}</option>
                {posts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {(p[tab] ?? p.es ?? p.en)?.title}
                  </option>
                ))}
              </select>
              {post && (
                <>
                  {missing.map((l) => (
                    <p key={l} className={styles.warnBox}>
                      {k('missingTranslation', { lang: langName(l) })}
                    </p>
                  ))}
                  <p className={styles.fieldHelp}>{k('snapshotNote')}</p>
                  {!locked && (
                    <div>
                      <button
                        type="button"
                        className={styles.ghostBtn}
                        disabled={!snapshotOutdated(form, post)}
                        onClick={() => {
                          setForm((cur) => withArticle(cur, post));
                          setDirty(true);
                          toast.success(k('refreshed'));
                        }}
                      >
                        <RefreshCw size={15} aria-hidden="true" />
                        {k('refresh')}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            {!locked && (
              <div className={nl.actions}>
                <AppButton size="sm" fullWidth={false} disabled={busy !== '' || !dirty} onClick={() => void save()}>
                  {busy === 'save' ? k('saving') : k('save')}
                </AppButton>
                <AppButton size="sm" variant="secondary" fullWidth={false} disabled={busy !== '' || !user?.email} onClick={() => void handleTest()}>
                  {busy === 'test' ? k('testing') : k('test')}
                </AppButton>
                <button
                  ref={sendBtnRef}
                  type="button"
                  className={styles.ghostBtn}
                  // No se deshabilita mientras carga los destinatarios: así conserva el foco y el diálogo se lo devuelve
                  disabled={(busy !== '' && busy !== 'recipients') || ready.length === 0}
                  aria-busy={busy === 'recipients'}
                  onClick={() => {
                    if (busy === '') void openSend();
                  }}
                >
                  <Send size={15} aria-hidden="true" />
                  {k('send')}
                </button>
                <span className={nl.spacer} />
                {id && (
                  <button ref={deleteBtnRef} type="button" className={styles.dangerBtn} disabled={busy !== ''} onClick={() => setDeleteOpen(true)}>
                    <Trash2 size={15} aria-hidden="true" />
                    {k('delete')}
                  </button>
                )}
              </div>
            )}
          </section>

          <section className={styles.card} aria-label={k('preview')} aria-busy={previewState === 'loading'}>
            <h2 className={styles.cardTitle}>{k('preview')}</h2>
            {preview && (form[f.subject].trim() && form[f.body].trim()) ? (
              <>
                <p className={nl.previewSubject}>{preview.subject}</p>
                <iframe
                  className={nl.previewFrame}
                  title={k('previewTitle', { lang: langName(tab) })}
                  srcDoc={preview.html}
                  sandbox=""
                />
              </>
            ) : previewState === 'error' ? (
              <p className={styles.empty} role="alert">
                {k('previewError')}
              </p>
            ) : previewState === 'loading' ? (
              <div className={styles.center}>
                <Spinner size="md" />
              </div>
            ) : (
              <p className={styles.empty}>{k('previewEmpty')}</p>
            )}
          </section>
        </div>
      </div>

      {recipients && (
        <InboxDialog
          role="alertdialog"
          describedBy={sendTextId}
          title={k('sendDialog')}
          onClose={() => {
            if (busy !== 'send') setRecipients(null);
          }}
          returnFocusRef={sendBtnRef}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} disabled={busy === 'send'} onClick={() => setRecipients(null)}>
                {t('admin.common.cancel')}
              </AppButton>
              <AppButton size="sm" fullWidth={false} disabled={busy === 'send' || recipientsTotal === 0} onClick={() => void handleSend()}>
                <Send size={15} aria-hidden="true" />
                {busy === 'send' ? k('sending') : k('sendConfirm')}
              </AppButton>
            </div>
          }
        >
          <div id={sendTextId} className={styles.dialogText}>
            <p>{recipientsTotal === 0 ? k('sendNone') : sendSentence(recipients)}</p>
            {recipients.skipped.length > 0 && (
              <ul className={nl.dialogList}>
                {recipients.skipped.map((l) => (
                  <li key={l}>{k('sendSkipped', { lang: langName(l) })}</li>
                ))}
              </ul>
            )}
            {recipientsTotal > 0 && <p>{k('sendFinal')}</p>}
          </div>
        </InboxDialog>
      )}

      {deleteOpen && (
        <InboxDialog
          role="alertdialog"
          describedBy={deleteTextId}
          title={k('deleteDialog')}
          onClose={() => {
            if (busy !== 'delete') setDeleteOpen(false);
          }}
          returnFocusRef={deleteBtnRef}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} disabled={busy === 'delete'} onClick={() => setDeleteOpen(false)}>
                {t('admin.common.cancel')}
              </AppButton>
              <button type="button" className={`${styles.dangerBtn} ${styles.dangerSolid}`} disabled={busy === 'delete'} onClick={() => void handleDelete()}>
                <Trash2 size={15} aria-hidden="true" />
                {k('deleteConfirm')}
              </button>
            </div>
          }
        >
          <p id={deleteTextId} className={styles.dialogText}>
            {k('deleteText')}
          </p>
        </InboxDialog>
      )}
    </>
  );
}
