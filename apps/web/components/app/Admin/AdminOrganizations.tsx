'use client';

import React, { useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronDown, ChevronLeft, ChevronRight, Info, Search } from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import PageHeader from '@/components/app/PageHeader/PageHeader';
import AppButton from '@/components/app/AppButton/AppButton';
import StatusPill from './StatusPill';
import {
  ADMIN_FILTER_PLANS,
  ORG_STATUSES,
  statusShortKey,
  statusLegend,
  formatNumber,
  formatUsd,
  isAdminFilterPlan,
  pageRange,
  planLabel,
  signupDate,
  type OrgStatus,
} from './adminFormat';
import styles from './Admin.module.css';

interface OrgListItem {
  id: string;
  name: string;
  slug: string;
  plan: string;
  status: OrgStatus;
  trialEndsAt: string | null;
  firstChargeAt: string | null;
  cancelAt?: string | null;
  parent: { id: string; name: string } | null;
  subAccountsCount: number;
  agentsCount: number;
  usersCount: number;
  messagesUsed: number;
  familyMessagesUsed: number | null;
  aiCostUsd: number;
  aiCostPercent: number | null;
  createdAt: string;
}

interface OrgListResponse {
  organizations: OrgListItem[];
  total: number;
  page: number;
  limit: number;
}

interface Counts {
  totalOrganizations: number;
  statusCounts: Record<OrgStatus, number>;
}

const LIMIT = 20;
type Sort = 'recent' | 'messages';

function isStatus(v: string | null): v is OrgStatus {
  return v !== null && (ORG_STATUSES as readonly string[]).includes(v);
}

/** "¿Qué significa cada estado?": desplegable con la misma etiqueta de color que la tabla. */
function StatusLegend() {
  const { t } = useTranslation();
  return (
    <details className={styles.stateLegend}>
      <summary className={styles.stateLegendToggle}>
        {t('admin.orgs.stateLegend.toggle')}
        <ChevronDown size={14} className={styles.stateLegendChevron} aria-hidden="true" />
      </summary>
      <dl className={styles.stateLegendList}>
        {statusLegend().map((item) => (
          <div key={item.status} className={styles.stateLegendRow}>
            <dt>
              <span className={`${styles.pill} ${styles[`tone_${item.tone}`]}`}>{t(item.labelKey)}</span>
            </dt>
            <dd className={styles.cardHelp}>{t(item.descKey)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** Ícono de información con texto al pasar el cursor, enfocar con teclado o tocar. Esc lo cierra. */
function InfoTip({ label, text }: { label: string; text: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  return (
    <span
      className={styles.infoTip}
      data-open={open || undefined}
      data-dismissed={dismissed || undefined}
      onMouseLeave={() => {
        setOpen(false);
        setDismissed(false);
      }}
    >
      <button
        type="button"
        className={styles.infoTipBtn}
        aria-label={label}
        aria-describedby={id}
        aria-expanded={open}
        onClick={() => {
          setDismissed(false);
          setOpen((v) => !v);
        }}
        onBlur={() => {
          setOpen(false);
          setDismissed(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setOpen(false);
            setDismissed(true);
          }
        }}
      >
        <Info size={13} aria-hidden="true" />
      </button>
      <span role="tooltip" id={id} className={styles.infoTipText}>
        {text}
      </span>
    </span>
  );
}

/** Los filtros viven en la URL (?q, plan, status, sort, page): el enlace se comparte y Atrás funciona. */
export default function AdminOrganizations() {
  const { t, language } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const q = params.get('q') ?? '';
  const planParam = params.get('plan');
  const plan = planParam && isAdminFilterPlan(planParam) ? planParam : '';
  const statusParam = params.get('status');
  const status = isStatus(statusParam) ? statusParam : '';
  const sort: Sort = params.get('sort') === 'messages' ? 'messages' : 'recent';
  const page = Math.max(1, parseInt(params.get('page') ?? '1', 10) || 1);

  const [searchText, setSearchText] = useState(q);
  const [data, setData] = useState<OrgListResponse | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [reloadKey, setReloadKey] = useState(0);

  function setParams(next: Record<string, string>, resetPage = true) {
    const sp = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v) sp.set(k, v);
      else sp.delete(k);
    }
    if (resetPage) sp.delete('page');
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  // Búsqueda mientras se escribe, con una pausa corta
  useEffect(() => {
    if (searchText.trim() === q) return;
    const id = setTimeout(() => setParams({ q: searchText.trim() }), 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo el texto dispara la búsqueda
  }, [searchText]);

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    const sp = new URLSearchParams({ page: String(page), limit: String(LIMIT), sort });
    if (q) sp.set('search', q);
    if (plan) sp.set('plan', plan);
    if (status) sp.set('status', status);
    api
      .get<OrgListResponse>(`/api/admin/organizations?${sp}`)
      .then((r) => {
        if (cancelled) return;
        setData(r);
        setState('ready');
      })
      .catch(() => {
        if (!cancelled) setState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [q, plan, status, sort, page, reloadKey]);

  useEffect(() => {
    api
      .get<Counts>('/api/admin/dashboard/stats')
      .then(setCounts)
      .catch(() => setCounts(null));
  }, []);

  const n = (v: number) => formatNumber(v, language);
  const total = data?.total ?? 0;
  const range = pageRange(page, LIMIT, total);
  const subtitle = counts
    ? t('admin.orgs.subtitle', {
        total: n(counts.totalOrganizations),
        trial: n(counts.statusCounts.trial),
        suspended: n(counts.statusCounts.suspended),
      })
    : undefined;

  return (
    <>
      <PageHeader title={t('admin.orgs.title')} subtitle={subtitle} />
      <div className={styles.body}>
        <div className={styles.toolbar} role="search">
          <label className={styles.searchBox}>
            <Search size={16} className={styles.searchIcon} aria-hidden="true" />
            <input
              type="search"
              className={styles.input}
              aria-label={t('admin.orgs.search')}
              placeholder={t('admin.orgs.search')}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </label>
          <label className={styles.filter}>
            {t('admin.orgs.plan')}
            <select className={styles.select} value={plan} onChange={(e) => setParams({ plan: e.target.value })}>
              <option value="">{t('admin.orgs.all')}</option>
              {ADMIN_FILTER_PLANS.map((p) => (
                <option key={p} value={p}>
                  {planLabel(p, t)}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.filter}>
            {t('admin.orgs.status')}
            <select className={styles.select} value={status} onChange={(e) => setParams({ status: e.target.value })}>
              <option value="">{t('admin.orgs.all')}</option>
              {ORG_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(statusShortKey(s))}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.filter}>
            {t('admin.orgs.sort')}
            <select className={styles.select} value={sort} onChange={(e) => setParams({ sort: e.target.value === 'messages' ? 'messages' : '' })}>
              <option value="recent">{t('admin.orgs.sortRecent')}</option>
              <option value="messages">{t('admin.orgs.sortMessages')}</option>
            </select>
          </label>
        </div>
        <StatusLegend />

        <section className={`${styles.card} ${styles.cardFlush}`} aria-label={t('admin.orgs.title')} aria-busy={state === 'loading'}>
          {state === 'loading' && !data ? (
            <div className={styles.center}>
              <Spinner size="md" />
            </div>
          ) : state === 'error' ? (
            <div className={styles.empty} role="alert">
              <p>{t('admin.common.loadError')}</p>
              <AppButton size="sm" variant="secondary" onClick={() => setReloadKey((k) => k + 1)}>
                {t('admin.common.retry')}
              </AppButton>
            </div>
          ) : !data || data.organizations.length === 0 ? (
            <p className={styles.empty}>{t('admin.orgs.empty')}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{t('admin.orgs.colOrg')}</th>
                    <th scope="col">{t('admin.orgs.colPlan')}</th>
                    <th scope="col">{t('admin.orgs.colStatus')}</th>
                    <th scope="col" className={styles.num}>{t('admin.orgs.colAgents')}</th>
                    <th scope="col" className={styles.num}>{t('admin.orgs.colPeople')}</th>
                    <th scope="col" className={styles.num}>
                      <span className={styles.thHelp}>
                        {t('admin.orgs.colMessages')}
                        <InfoTip label={t('admin.orgs.messagesHelpLabel')} text={t('admin.orgs.messagesHelp')} />
                      </span>
                    </th>
                    <th scope="col" className={styles.num}>
                      <span className={styles.thHelp}>
                        {t('admin.orgs.colAiCost')}
                        <InfoTip label={t('admin.orgs.aiCostHelpLabel')} text={t('admin.orgs.aiCostHelp')} />
                      </span>
                    </th>
                    <th scope="col">{t('admin.orgs.colSignedUp')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.organizations.map((o) => {
                    const when = signupDate(o.createdAt, language);
                    return (
                      <tr key={o.id}>
                        <td>
                          <Link href={`/admin/organizations/${o.id}`} className={styles.rowLink}>
                            {o.name}
                            <span className={styles.slug}>{o.slug}</span>
                          </Link>
                        </td>
                        <td>
                          <span className={styles.pill}>{planLabel(o.plan, t)}</span>
                        </td>
                        <td>
                          <StatusPill org={o} linkParent />
                        </td>
                        <td className={styles.num}>{n(o.agentsCount)}</td>
                        <td className={styles.num}>{n(o.usersCount)}</td>
                        <td className={styles.num}>
                          {n(o.messagesUsed)}
                          {o.familyMessagesUsed !== null && (
                            <span className={styles.sub}>{t('admin.orgs.family', { count: n(o.familyMessagesUsed) })}</span>
                          )}
                        </td>
                        <td className={styles.num}>
                          {formatUsd(o.aiCostUsd, language)}
                          {o.aiCostPercent !== null && (
                            <span className={styles.sub}>{t('admin.orgs.aiCostPercent', { percent: n(o.aiCostPercent) })}</span>
                          )}
                        </td>
                        <td className={styles.muted}>{when.key ? t(`admin.common.${when.key}`) : when.text}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {data && total > 0 && (
            <nav className={styles.pager} aria-label={t('admin.orgs.pagination')}>
              <span className={styles.pagerRange}>
                {t('admin.orgs.range', { from: n(range.from), to: n(range.to), total: n(total) })}
              </span>
              <button
                type="button"
                className={styles.ghostBtn}
                disabled={page <= 1}
                onClick={() => setParams({ page: String(page - 1) }, false)}
              >
                <ChevronLeft size={15} aria-hidden="true" />
                {t('admin.orgs.prev')}
              </button>
              <span>{t('admin.orgs.page', { page: n(page), pages: n(range.pages) })}</span>
              <button
                type="button"
                className={styles.ghostBtn}
                disabled={page >= range.pages}
                onClick={() => setParams({ page: String(page + 1) }, false)}
              >
                {t('admin.orgs.next')}
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </nav>
          )}
        </section>
      </div>
    </>
  );
}
