'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Search, UserMinus } from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { useToast } from '@/components/ui/Toast';
import Spinner from '@/components/ui/Spinner';
import PageHeader from '@/components/app/PageHeader/PageHeader';
import AppButton from '@/components/app/AppButton/AppButton';
import InboxDialog from '@/components/app/Inbox/InboxDialog';
import AdminNewsletterNav from './AdminNewsletterNav';
import { formatNumber, pageRange } from './adminFormat';
import { formatDateTime, subscribersEmptyKey, type NlLang } from './newsletterFormat';
import styles from './Admin.module.css';
import nl from './AdminNewsletter.module.css';

type SubStatus = 'pending' | 'confirmed' | 'unsubscribed';

interface Subscriber {
  id: string;
  email: string;
  language: NlLang;
  status: SubStatus;
  source: string;
  createdAt: string;
  confirmedAt: string | null;
  unsubscribedAt: string | null;
}

interface ListResponse {
  subscribers: Subscriber[];
  total: number;
  page: number;
  limit: number;
}

interface Stats {
  total: number;
  byStatus: Record<SubStatus, number>;
  confirmedByLanguage: Record<NlLang, number>;
}

const LIMIT = 25;
const STATUSES: readonly SubStatus[] = ['confirmed', 'pending', 'unsubscribed'];
const STATUS_KEY: Record<SubStatus, string> = {
  pending: 'statusPending',
  confirmed: 'statusConfirmed',
  unsubscribed: 'statusUnsubscribed',
};
const STATUS_TONE: Record<SubStatus, string> = { pending: 'tone_warn', confirmed: 'tone_ok', unsubscribed: 'tone_neutral' };

/** Admin › Newsletter › Suscriptores (web-63). */
export default function AdminNewsletterSubscribers() {
  const { t, language } = useTranslation();
  const toast = useToast();
  const k = (key: string, vars?: Record<string, string>) => t(`admin.newsletter.subs.${key}`, vars);
  const n = (v: number) => formatNumber(v, language);

  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<SubStatus | ''>('');
  const [lang, setLang] = useState<NlLang | ''>('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResponse | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [reloadKey, setReloadKey] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [target, setTarget] = useState<Subscriber | null>(null);
  const [busy, setBusy] = useState(false);
  const returnRef = useRef<HTMLElement | null>(null);
  const dialogTextId = useId();

  useEffect(() => {
    const id = setTimeout(() => {
      if (searchText.trim() !== search) {
        setSearch(searchText.trim());
        setPage(1);
      }
    }, 300);
    return () => clearTimeout(id);
  }, [searchText, search]);

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    const sp = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
    if (search) sp.set('search', search);
    if (status) sp.set('status', status);
    if (lang) sp.set('language', lang);
    Promise.all([
      api.get<ListResponse>(`/api/admin/newsletter/subscribers?${sp}`),
      api.get<Stats>('/api/admin/newsletter/stats'),
    ])
      .then(([list, s]) => {
        if (cancelled) return;
        setData(list);
        setStats(s);
        setState('ready');
      })
      .catch(() => {
        if (!cancelled) setState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [search, status, lang, page, reloadKey]);

  async function handleExport() {
    setExporting(true);
    try {
      const { blob, filename } = await api.download('/api/admin/newsletter/export');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename ?? 'newsletter-confirmed.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.error(k('exportError'));
    } finally {
      setExporting(false);
    }
  }

  async function handleUnsubscribe() {
    if (!target) return;
    setBusy(true);
    try {
      await api.post(`/api/admin/newsletter/subscribers/${target.id}/unsubscribe`);
      toast.success(k('unsubDone', { email: target.email }));
      setTarget(null);
      setReloadKey((x) => x + 1);
    } catch {
      toast.error(k('unsubError'));
    } finally {
      setBusy(false);
    }
  }

  const total = data?.total ?? 0;
  const range = pageRange(page, LIMIT, total);
  const subtitle = stats ? k('subtitle', { total: n(stats.total), confirmed: n(stats.byStatus.confirmed) }) : undefined;

  return (
    <>
      <PageHeader
        title={t('admin.newsletter.title')}
        subtitle={subtitle}
        actions={
          <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => void handleExport()} disabled={exporting}>
            <Download size={15} aria-hidden="true" />
            {exporting ? k('exporting') : k('export')}
          </AppButton>
        }
      />
      <div className={styles.body}>
        <AdminNewsletterNav active="subscribers" />
        {stats && (
          <div className={nl.kpis5}>
            {[
              { label: k('kpiConfirmed'), value: stats.byStatus.confirmed },
              { label: k('kpiEs'), value: stats.confirmedByLanguage.es },
              { label: k('kpiEn'), value: stats.confirmedByLanguage.en },
              { label: k('kpiPending'), value: stats.byStatus.pending },
              { label: k('kpiUnsub'), value: stats.byStatus.unsubscribed },
            ].map((x) => (
              <div key={x.label} className={styles.kpi}>
                <span className={styles.kpiLabel}>{x.label}</span>
                <span className={styles.kpiValue}>{n(x.value)}</span>
              </div>
            ))}
          </div>
        )}

        <div className={styles.toolbar} role="search">
          <label className={styles.searchBox}>
            <Search size={16} className={styles.searchIcon} aria-hidden="true" />
            <input
              type="search"
              className={styles.input}
              aria-label={k('search')}
              placeholder={k('search')}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </label>
          <label className={styles.filter}>
            {k('status')}
            <select
              className={styles.select}
              value={status}
              onChange={(e) => {
                setStatus((e.target.value as SubStatus | '') || '');
                setPage(1);
              }}
            >
              <option value="">{k('all')}</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {k(STATUS_KEY[s])}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.filter}>
            {k('language')}
            <select
              className={styles.select}
              value={lang}
              onChange={(e) => {
                setLang((e.target.value as NlLang | '') || '');
                setPage(1);
              }}
            >
              <option value="">{k('all')}</option>
              <option value="es">{k('langEs')}</option>
              <option value="en">{k('langEn')}</option>
            </select>
          </label>
        </div>

        <section className={`${styles.card} ${styles.cardFlush}`} aria-label={t('admin.newsletter.tabs.subscribers')} aria-busy={state === 'loading'}>
          {state === 'loading' && !data ? (
            <div className={styles.center}>
              <Spinner size="md" />
            </div>
          ) : state === 'error' ? (
            <div className={styles.empty} role="alert">
              <p>{t('admin.common.loadError')}</p>
              <AppButton size="sm" variant="secondary" onClick={() => setReloadKey((x) => x + 1)}>
                {t('admin.common.retry')}
              </AppButton>
            </div>
          ) : !data || data.subscribers.length === 0 ? (
            <p className={styles.empty}>{k(subscribersEmptyKey({ search, status, language: lang }))}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{k('colEmail')}</th>
                    <th scope="col">{k('colLang')}</th>
                    <th scope="col">{k('colStatus')}</th>
                    <th scope="col">{k('colSource')}</th>
                    <th scope="col">{k('colCreated')}</th>
                    <th scope="col">{k('colConfirmed')}</th>
                    <th scope="col">
                      <span className={styles.muted}>{k('colActions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.subscribers.map((s) => (
                    <tr key={s.id}>
                      <td className={nl.email}>{s.email}</td>
                      <td>{s.language.toUpperCase()}</td>
                      <td>
                        <span className={`${styles.pill} ${styles[STATUS_TONE[s.status]] ?? ''}`}>{k(STATUS_KEY[s.status])}</span>
                      </td>
                      <td className={nl.source}>{s.source}</td>
                      <td className={styles.muted}>{formatDateTime(s.createdAt, language)}</td>
                      <td className={styles.muted}>{formatDateTime(s.confirmedAt, language)}</td>
                      <td>
                        {s.status !== 'unsubscribed' && (
                          <button
                            type="button"
                            className={styles.ghostBtn}
                            onClick={(e) => {
                              returnRef.current = e.currentTarget;
                              setTarget(s);
                            }}
                          >
                            <UserMinus size={15} aria-hidden="true" />
                            {k('unsubscribe')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data && total > 0 && (
            <nav className={styles.pager} aria-label={k('pagination')}>
              <span className={styles.pagerRange}>{k('range', { from: n(range.from), to: n(range.to), total: n(total) })}</span>
              <button type="button" className={styles.ghostBtn} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                <ChevronLeft size={15} aria-hidden="true" />
                {k('prev')}
              </button>
              <button type="button" className={styles.ghostBtn} disabled={page >= range.pages} onClick={() => setPage((p) => p + 1)}>
                {k('next')}
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </nav>
          )}
        </section>
      </div>

      {target && (
        <InboxDialog
          role="alertdialog"
          describedBy={dialogTextId}
          title={k('unsubDialog', { email: target.email })}
          onClose={() => {
            if (!busy) setTarget(null);
          }}
          returnFocusRef={returnRef}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} disabled={busy} onClick={() => setTarget(null)}>
                {t('admin.common.cancel')}
              </AppButton>
              <button type="button" className={`${styles.dangerBtn} ${styles.dangerSolid}`} disabled={busy} onClick={() => void handleUnsubscribe()} data-autofocus>
                <UserMinus size={15} aria-hidden="true" />
                {k('unsubConfirm')}
              </button>
            </div>
          }
        >
          <p id={dialogTextId} className={styles.dialogText}>
            {k('unsubText')}
          </p>
        </InboxDialog>
      )}
    </>
  );
}
