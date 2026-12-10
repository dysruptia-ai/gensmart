'use client';

import { knownService } from '@gensmart/shared';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, Download, RotateCcw, Search, Users } from 'lucide-react';
import { api, getAccessToken } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { useAuth } from '@/contexts/AuthContext';
import { getNavItem } from '@/lib/app-nav';
import PageHeader from '../PageHeader/PageHeader';
import ChipSelect from '../ChipSelect/ChipSelect';
import ChipMultiSelect from '../ChipSelect/ChipMultiSelect';
import Notice from '../Notice/Notice';
import InboxButton from '../Inbox/InboxButton';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import { relativeTime } from '../Inbox/inboxFormat';
import { getChannelMeta } from '../Inbox/channelMeta';
import ContactAvatar from './ContactAvatar';
import ScorePill from './ScorePill';
import StagePill from './StagePill';
import {
  SCORE_RANGES,
  contactFiltersQuery,
  contactLimitNotice,
  contactsApiQuery,
  exportBody,
  hasActiveFilters,
  pageRange,
  readContactFilters,
  type ContactFilters,
} from './contactsFormat';
import { FUNNEL_STAGES, type ContactListItem, type ContactsResponse, type FunnelStage } from './types';
import styles from './ContactsScreen.module.css';

interface Settled {
  key: string;
  data: ContactsResponse | null;
  error: boolean;
}

/**
 * Contactos (web-55): lo de producción (buscar, filtros por agente, etapa y puntaje, la tabla, 20 por
 * página y exportar CSV con los filtros) con los filtros en la URL, la etapa múltiple y el aviso del límite.
 * En el teléfono la tabla pasa a tarjetas.
 */
export default function ContactsScreen() {
  const { t, language } = useTranslation();
  const { user } = useAuth();
  // web-59: exportar es solo de owner y admin (POST /api/contacts/export).
  const canManage = user?.role === 'owner' || user?.role === 'admin';
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const nav = getNavItem('contacts');
  const filters = useMemo(() => readContactFilters(new URLSearchParams(searchParams.toString())), [searchParams]);
  const [search, setSearch] = useState(filters.q);
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([]);
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<Settled>({ key: '', data: null, error: false });
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);

  const setFilters = useCallback(
    (patch: Partial<ContactFilters>) => {
      // Cambiar un filtro vuelve a la página 1, como producción
      const next = { ...filters, page: 1, ...patch };
      const s = contactFiltersQuery(next);
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [filters, pathname, router]
  );

  // El buscador escribe en la URL con una pausa corta
  useEffect(() => {
    if (search === filters.q) return;
    const id = setTimeout(() => setFilters({ q: search }), 300);
    return () => clearTimeout(id);
  }, [search, filters.q, setFilters]);

  const apiQuery = contactsApiQuery(filters);
  const key = `${apiQuery}#${attempt}`;
  useEffect(() => {
    let alive = true;
    api
      .get<ContactsResponse>(`/api/contacts?${apiQuery}`)
      .then((data) => alive && setSettled({ key, data, error: false }))
      .catch(() => alive && setSettled((s) => ({ key, data: s.data, error: true })));
    return () => {
      alive = false;
    };
  }, [apiQuery, key]);
  const loading = settled.key !== key;
  const data = settled.data;
  const error = !loading && settled.error;

  useEffect(() => {
    api
      .get<{ agents: Array<{ id: string; name: string }> }>('/api/agents?limit=100')
      .then((d) => setAgents(d.agents ?? []))
      .catch(() => setAgents([]));
  }, []);

  const handleExport = async () => {
    setExporting(true);
    try {
      // La misma llamada de producción
      const token = getAccessToken();
      const res = await fetch(`${process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:4000'}/api/contacts/export`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(exportBody(filters, language === 'es' ? 'es' : 'en')),
      });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = language === 'es' ? 'contactos.csv' : 'contacts.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setToast({ id: Date.now(), text: t('contactsList.exportError') });
    } finally {
      setExporting(false);
    }
  };

  const active = hasActiveFilters(filters);
  const num = (n: number) => n.toLocaleString(language === 'es' ? 'es' : 'en-US');
  const notice = contactLimitNotice(data?.usage);
  const scoreOptions = [
    ...SCORE_RANGES.map((r) => ({ value: r, label: t(`contactsList.score.${r}`) })),
    ...(filters.score && !(SCORE_RANGES as readonly string[]).includes(filters.score)
      ? [{ value: filters.score, label: t('contactsList.score.custom', { range: filters.score.replace('-', '–') }) }]
      : []),
  ];
  const stageOptions = FUNNEL_STAGES.map((s) => ({ value: s, label: t(`contacts.stages.${s}`) }));

  const exportButton = canManage ? (
    <InboxButton icon={Download} loading={exporting} onClick={() => void handleExport()} compactLabel disabled={!data || data.total === 0}>
      {t('contactsList.export')}
    </InboxButton>
  ) : (
    <p className={styles.memberHint}>{t('contactsList.onlyManagersExport')}</p>
  );

  const nameOf = (c: ContactListItem) => c.name || c.phone || c.email || t('contactsList.noName');
  const channelLabel = (ch: string) => {
    const key = `myAgents.channels.${ch === 'messenger' ? 'facebook' : ch}`;
    const label = t(key);
    return label === key ? getChannelMeta(ch).label : label;
  };

  let body: React.ReactNode;
  if (error && !data) {
    body = (
      <div className={styles.state} role="alert">
        <p>{t('contactsList.error')}</p>
        <InboxButton icon={RotateCcw} onClick={() => setAttempt((n) => n + 1)}>
          {t('today.retry')}
        </InboxButton>
      </div>
    );
  } else if (!data) {
    body = (
      <div className={styles.skeleton} aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className={styles.skRow} />
        ))}
      </div>
    );
  } else if (data.total === 0 && !active) {
    body = (
      <div className={styles.state}>
        <Users size={28} aria-hidden="true" />
        <h2 className={styles.stateTitle}>{t('contactsList.empty.title')}</h2>
        <p>{t('contactsList.empty.text')}</p>
      </div>
    );
  } else if (data.total === 0) {
    body = (
      <div className={styles.state}>
        <p>{t('contactsList.noResults')}</p>
        <InboxButton
          onClick={() => {
            setSearch('');
            setFilters({ q: '', agent: null, stages: [], score: null });
          }}
        >
          {t('contactsList.clear')}
        </InboxButton>
      </div>
    );
  } else {
    const range = pageRange(data.page, data.total, data.limit);
    body = (
      <div className={`${styles.results} ${loading ? styles.stale : ''}`} aria-busy={loading || undefined}>
        {error && (
          <Notice kind="error" action={<InboxButton icon={RotateCcw} onClick={() => setAttempt((n) => n + 1)}>{t('today.retry')}</InboxButton>}>
            {t('contactsList.error')}
          </Notice>
        )}
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t('contactsList.cols.name')}</th>
                <th scope="col">{t('contactsList.cols.email')}</th>
                <th scope="col">{t('contactsList.cols.phone')}</th>
                <th scope="col">{t('contactsList.cols.agent')}</th>
                <th scope="col">{t('contactsList.cols.score')}</th>
                <th scope="col">{t('contactsList.cols.stage')}</th>
                <th scope="col">{t('contactsList.cols.service')}</th>
                <th scope="col">{t('contactsList.cols.created')}</th>
              </tr>
            </thead>
            <tbody>
              {data.contacts.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link href={`/dashboard/contacts/${c.id}`} className={styles.nameLink}>
                      <ContactAvatar name={nameOf(c)} src={c.avatar_url} />
                      <span>{nameOf(c)}</span>
                    </Link>
                  </td>
                  <td className={styles.muted}>{c.email ?? '—'}</td>
                  <td className={styles.muted}>{c.phone ?? '—'}</td>
                  <td>
                    {c.agent_name ? (
                      <span className={styles.agentCell}>
                        <span>{c.agent_name}</span>
                        {c.source_channel && <span className={styles.channel}>{channelLabel(c.source_channel)}</span>}
                      </span>
                    ) : (
                      <span className={styles.muted}>—</span>
                    )}
                  </td>
                  <td>
                    <ScorePill score={c.ai_score} label={t('contactsList.scoreOf', { score: c.ai_score ?? 0 })} />
                  </td>
                  <td>
                    <StagePill stage={c.funnel_stage} />
                  </td>
                  <td className={styles.muted}>{knownService(c.ai_service) ?? '—'}</td>
                  <td className={styles.muted}>{relativeTime(c.created_at, language)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <ul className={styles.cards}>
          {data.contacts.map((c) => (
            <li key={c.id}>
              <Link href={`/dashboard/contacts/${c.id}`} className={styles.card}>
                <ContactAvatar name={nameOf(c)} src={c.avatar_url} />
                <span className={styles.cardBody}>
                  <span className={styles.cardTop}>
                    <b className={styles.cardName}>{nameOf(c)}</b>
                    <ScorePill score={c.ai_score} label={t('contactsList.scoreOf', { score: c.ai_score ?? 0 })} />
                  </span>
                  {(knownService(c.ai_service) || c.email || c.phone) && <span className={styles.cardSub}>{knownService(c.ai_service) || c.email || c.phone}</span>}
                  <span className={styles.cardMeta}>
                    <StagePill stage={c.funnel_stage} />
                    {c.source_channel && <span className={styles.channel}>{channelLabel(c.source_channel)}</span>}
                    <span>{relativeTime(c.created_at, language)}</span>
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>

        {data.totalPages > 1 && (
          <nav className={styles.pager} aria-label={t('contactsList.pages')}>
            <span className={styles.pagerRange}>
              {t('contactsList.range', { from: num(range.from), to: num(range.to), total: num(data.total) })}
            </span>
            <InboxButton icon={ChevronLeft} disabled={data.page <= 1} onClick={() => setFilters({ page: data.page - 1 })} compactLabel>
              {t('contactsList.prev')}
            </InboxButton>
            <span className={styles.pagerInfo} aria-current="page">
              {t('contactsList.pageInfo', { page: data.page, total: data.totalPages })}
            </span>
            <InboxButton
              icon={ChevronRight}
              disabled={data.page >= data.totalPages}
              onClick={() => setFilters({ page: data.page + 1 })}
              compactLabel
            >
              {t('contactsList.next')}
            </InboxButton>
          </nav>
        )}
      </div>
    );
  }

  return (
    <div className={styles.screen}>
      <PageHeader title={t(nav.labelKey)} subtitle={t(nav.subtitleKey)} actions={exportButton} />
      <div className={styles.content}>
        <div className={styles.toolbar}>
          <label className={styles.search}>
            <Search size={15} aria-hidden="true" />
            <span className="gsSr">{t('contactsList.searchLabel')}</span>
            <input type="search" value={search} placeholder={t('contactsList.searchPlaceholder')} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <div className={styles.chips}>
            <ChipSelect
              label={t('contactsList.filters.agent')}
              allLabel={t('contactsList.filters.allAgents')}
              value={filters.agent}
              options={agents.map((a) => ({ value: a.id, label: a.name }))}
              onChange={(v) => setFilters({ agent: v })}
            />
            <ChipMultiSelect
              label={t('contactsList.filters.stage')}
              allLabel={t('contactsList.filters.allStages')}
              value={filters.stages}
              options={stageOptions}
              onChange={(v) => setFilters({ stages: v as FunnelStage[] })}
            />
            <ChipSelect
              label={t('contactsList.filters.score')}
              allLabel={t('contactsList.filters.allScores')}
              value={filters.score}
              options={scoreOptions}
              onChange={(v) => setFilters({ score: v })}
            />
            {active && (
              <button
                type="button"
                className={styles.clear}
                onClick={() => {
                  setSearch('');
                  setFilters({ q: '', agent: null, stages: [], score: null });
                }}
              >
                {t('contactsList.clear')}
              </button>
            )}
          </div>
          {data && (
            <span className={styles.count} role="status">
              {active ? t('contactsList.countFiltered', { count: data.total }) : t('contactsList.countAll', { count: data.total })}
            </span>
          )}
        </div>

        {notice && (
          <Notice
            kind={notice.over ? 'warning' : 'info'}
            action={
              <Link href="/dashboard/billing" className={styles.noticeLink}>
                {t('contactsList.limit.link')}
              </Link>
            }
          >
            {t(notice.over ? 'contactsList.limit.over' : 'contactsList.limit.near', { used: num(notice.used), limit: num(notice.limit) })}
          </Notice>
        )}

        {body}
      </div>
      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
