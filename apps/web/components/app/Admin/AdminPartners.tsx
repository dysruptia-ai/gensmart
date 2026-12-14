'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, Search } from 'lucide-react';
import type { PartnerPayoutBlocker, PartnerStatus, PartnerTier } from '@gensmart/shared';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import PageHeader from '@/components/app/PageHeader/PageHeader';
import AppButton from '@/components/app/AppButton/AppButton';
import { formatPartnerUsd } from '@/components/app/Partners/partnersFormat';
import AdminPartnersTabs from './AdminPartnersTabs';
import { formatNumber, shortDate } from './adminFormat';
import {
  PARTNER_PAYOUT_FILTERS,
  PARTNER_STATUSES,
  PARTNER_TIERS,
  isPartnerPayoutFilter,
  isPartnerStatus,
  isPartnerTier,
  partnerStatusTone,
} from './partnersAdminFormat';
import styles from './Admin.module.css';
import ps from './AdminPartners.module.css';

interface PartnerRow {
  id: string;
  displayName: string;
  userName: string;
  userEmail: string;
  code: string;
  status: PartnerStatus;
  tier: PartnerTier;
  clicks: number;
  signups: number;
  payingCustomers: number;
  approvedUnpaidUsd: number;
  openRefundAlerts: number;
  createdAt: string;
  /** web-86: qué falta para que salga su pago. */
  payoutBlockers: PartnerPayoutBlocker[];
}

/**
 * web-65: Admin › Socios. Lista con filtros por estado y nivel (en la URL); las solicitudes nuevas
 * primero. El contador del menú son las solicitudes `applied` y las alertas de reembolso sin revisar.
 */
export default function AdminPartners() {
  const { t, language } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const statusParam = params.get('status');
  const status = isPartnerStatus(statusParam) ? statusParam : '';
  const tierParam = params.get('tier');
  const tier = isPartnerTier(tierParam) ? tierParam : '';
  const q = params.get('q') ?? '';
  const payoutParam = params.get('payout');
  const payout = isPartnerPayoutFilter(payoutParam) ? payoutParam : '';

  const [searchText, setSearchText] = useState(q);
  const [rows, setRows] = useState<PartnerRow[] | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [reloadKey, setReloadKey] = useState(0);

  function setParams(next: Record<string, string>) {
    const sp = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v) sp.set(k, v);
      else sp.delete(k);
    }
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  useEffect(() => {
    if (searchText.trim() === q) return;
    const id = setTimeout(() => setParams({ q: searchText.trim() }), 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo el texto dispara la búsqueda
  }, [searchText]);

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    const sp = new URLSearchParams();
    if (status) sp.set('status', status);
    if (tier) sp.set('tier', tier);
    if (q) sp.set('q', q);
    if (payout) sp.set('payout', payout);
    api
      .get<{ partners: PartnerRow[] }>(`/api/admin/partners${sp.size ? `?${sp}` : ''}`)
      .then((r) => {
        if (cancelled) return;
        setRows(r.partners);
        setState('ready');
      })
      .catch(() => !cancelled && setState('error'));
    return () => {
      cancelled = true;
    };
  }, [status, tier, q, payout, reloadKey]);

  const n = (v: number) => formatNumber(v, language);
  const applied = rows?.filter((r) => r.status === 'applied').length ?? 0;

  return (
    <>
      <PageHeader
        title={t('admin.partners.title')}
        subtitle={
          rows
            ? `${t('admin.partners.subtitleTotal', { count: rows.length, num: n(rows.length) })} · ${t('admin.partners.subtitleApplied', { count: applied, num: n(applied) })}`
            : undefined
        }
      />
      <div className={styles.body}>
        <AdminPartnersTabs active="list" />
        <div className={styles.toolbar} role="search">
          <label className={styles.searchBox}>
            <Search size={16} className={styles.searchIcon} aria-hidden="true" />
            <input
              type="search"
              className={styles.input}
              aria-label={t('admin.partners.search')}
              placeholder={t('admin.partners.search')}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </label>
          <label className={styles.filter}>
            {t('admin.partners.status')}
            <select className={styles.select} value={status} onChange={(e) => setParams({ status: e.target.value })}>
              <option value="">{t('admin.orgs.all')}</option>
              {PARTNER_STATUSES.map((s) => (
                <option key={s} value={s}>{t(`admin.partners.statuses.${s}`)}</option>
              ))}
            </select>
          </label>
          <label className={styles.filter}>
            {t('admin.partners.tier')}
            <select className={styles.select} value={tier} onChange={(e) => setParams({ tier: e.target.value })}>
              <option value="">{t('admin.orgs.all')}</option>
              {PARTNER_TIERS.map((x) => (
                <option key={x} value={x}>{t(`admin.partners.tiers.${x}`)}</option>
              ))}
            </select>
          </label>
          <label className={styles.filter}>
            {t('admin.partners.payoutFilter')}
            <select className={styles.select} value={payout} onChange={(e) => setParams({ payout: e.target.value })}>
              <option value="">{t('admin.partners.payoutFilters.all')}</option>
              {PARTNER_PAYOUT_FILTERS.map((f) => (
                <option key={f} value={f}>{t(`admin.partners.payoutFilters.${f}`)}</option>
              ))}
            </select>
          </label>
        </div>

        <section className={`${styles.card} ${styles.cardFlush}`} aria-label={t('admin.partners.title')} aria-busy={state === 'loading'}>
          {state === 'loading' && !rows ? (
            <div className={styles.center}><Spinner size="md" /></div>
          ) : state === 'error' ? (
            <div className={styles.empty} role="alert">
              <p>{t('admin.common.loadError')}</p>
              <AppButton size="sm" variant="secondary" onClick={() => setReloadKey((k) => k + 1)}>{t('admin.common.retry')}</AppButton>
            </div>
          ) : !rows || rows.length === 0 ? (
            <p className={styles.empty}>{t('admin.partners.empty')}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{t('admin.partners.colPartner')}</th>
                    <th scope="col">{t('admin.partners.colCode')}</th>
                    <th scope="col">{t('admin.partners.colTier')}</th>
                    <th scope="col">{t('admin.partners.colStatus')}</th>
                    <th scope="col" className={styles.num}>{t('admin.partners.colClicks')}</th>
                    <th scope="col" className={styles.num}>{t('admin.partners.colSignups')}</th>
                    <th scope="col" className={styles.num}>{t('admin.partners.colPaying')}</th>
                    <th scope="col" className={styles.num}>{t('admin.partners.colUnpaid')}</th>
                    <th scope="col">{t('admin.partners.colPayout')}</th>
                    <th scope="col">{t('admin.partners.colApplied')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <Link href={`/admin/partners/${r.id}`} className={styles.rowLink}>
                          {r.displayName}
                          <span className={styles.slug}>{r.userName} · {r.userEmail}</span>
                        </Link>
                      </td>
                      <td className={styles.mono}>{r.code}</td>
                      <td>{t(`admin.partners.tiers.${r.tier}`)}</td>
                      <td>
                        <span className={`${styles.pill} ${styles[`tone_${partnerStatusTone(r.status)}`]}`}>{t(`admin.partners.statuses.${r.status}`)}</span>
                        {r.openRefundAlerts > 0 && (
                          <span className={styles.sub}>
                            <AlertTriangle size={12} aria-hidden="true" /> {t('admin.partners.alertsCount', { count: r.openRefundAlerts })}
                          </span>
                        )}
                      </td>
                      <td className={styles.num}>{n(r.clicks)}</td>
                      <td className={styles.num}>{n(r.signups)}</td>
                      <td className={styles.num}>{n(r.payingCustomers)}</td>
                      <td className={`${styles.num} ${r.approvedUnpaidUsd < 0 ? ps.negative : ''}`}>{formatPartnerUsd(r.approvedUnpaidUsd, language)}</td>
                      <td>
                        {r.status !== 'approved' ? (
                          <span className={styles.muted}>—</span>
                        ) : r.payoutBlockers.length === 0 ? (
                          <span className={`${styles.pill} ${styles.tone_ok}`}>{t('admin.partners.payoutSetup.ready')}</span>
                        ) : (
                          r.payoutBlockers.map((b) => (
                            <span key={b} className={styles.sub}>{t(`admin.partners.payoutBlockers.${b}`)}</span>
                          ))
                        )}
                      </td>
                      <td className={styles.muted}>{shortDate(r.createdAt, language)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
