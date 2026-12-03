'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import PageHeader from '@/components/app/PageHeader/PageHeader';
import AppButton from '@/components/app/AppButton/AppButton';
import AppButtonLink from '@/components/app/AppButton/AppButtonLink';
import AdminNewsletterNav from './AdminNewsletterNav';
import { formatNumber } from './adminFormat';
import { formatDateTime, sendProgress, type CampaignForm } from './newsletterFormat';
import styles from './Admin.module.css';
import nl from './AdminNewsletter.module.css';

export type CampaignStatus = 'draft' | 'sending' | 'sent' | 'failed';

export interface Campaign extends CampaignForm {
  id: string;
  status: CampaignStatus;
  sentAt: string | null;
  total: number;
  sent: number;
  failed: number;
  queued: number;
  createdAt: string;
  updatedAt: string;
}

export const CAMPAIGN_STATUS_KEY: Record<CampaignStatus, string> = {
  draft: 'statusDraft',
  sending: 'statusSending',
  sent: 'statusSent',
  failed: 'statusFailed',
};
export const CAMPAIGN_STATUS_TONE: Record<CampaignStatus, string> = {
  draft: 'tone_neutral',
  sending: 'tone_info',
  sent: 'tone_ok',
  failed: 'tone_err',
};

/** Admin › Newsletter › Campañas (web-63). Mientras alguna se envía, la lista se refresca sola. */
export default function AdminNewsletterCampaigns() {
  const { t, language } = useTranslation();
  const k = (key: string, vars?: Record<string, string>) => t(`admin.newsletter.camps.${key}`, vars);
  const n = (v: number) => formatNumber(v, language);
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ campaigns: Campaign[] }>('/api/admin/newsletter/campaigns')
      .then((r) => {
        if (cancelled) return;
        setCampaigns(r.campaigns);
        setState('ready');
      })
      .catch(() => {
        if (!cancelled) setState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const anySending = campaigns?.some((c) => c.status === 'sending') ?? false;
  useEffect(() => {
    if (!anySending) return;
    const id = setInterval(() => setReloadKey((x) => x + 1), 4000);
    return () => clearInterval(id);
  }, [anySending]);

  return (
    <>
      <PageHeader
        title={t('admin.newsletter.title')}
        subtitle={k('subtitle')}
        actions={
          // La fila se crea al primer "Guardar" del editor, no al entrar
          <AppButtonLink size="sm" fullWidth={false} href="/admin/newsletter/campaigns/new">
            <Plus size={15} aria-hidden="true" />
            {k('new')}
          </AppButtonLink>
        }
      />
      <div className={styles.body}>
        <AdminNewsletterNav active="campaigns" />
        <section className={`${styles.card} ${styles.cardFlush}`} aria-label={t('admin.newsletter.tabs.campaigns')} aria-busy={state === 'loading'}>
          {state === 'loading' && !campaigns ? (
            <div className={styles.center}>
              <Spinner size="md" />
            </div>
          ) : state === 'error' && !campaigns ? (
            <div className={styles.empty} role="alert">
              <p>{t('admin.common.loadError')}</p>
              <AppButton size="sm" variant="secondary" onClick={() => setReloadKey((x) => x + 1)}>
                {t('admin.common.retry')}
              </AppButton>
            </div>
          ) : !campaigns || campaigns.length === 0 ? (
            <p className={styles.empty}>{k('empty')}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{k('colSubject')}</th>
                    <th scope="col">{k('colStatus')}</th>
                    <th scope="col">{k('colProgress')}</th>
                    <th scope="col">{k('colDate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((c) => {
                    const subject = c.subjectEs.trim() || c.subjectEn.trim() || k('noSubject');
                    const pct = sendProgress(c);
                    return (
                      <tr key={c.id}>
                        <td>
                          <Link href={`/admin/newsletter/campaigns/${c.id}`} className={styles.rowLink}>
                            {subject}
                          </Link>
                        </td>
                        <td>
                          <span className={`${styles.pill} ${styles[CAMPAIGN_STATUS_TONE[c.status]] ?? ''}`}>{k(CAMPAIGN_STATUS_KEY[c.status])}</span>
                        </td>
                        <td>
                          {c.status === 'draft' ? (
                            <span className={styles.muted}>—</span>
                          ) : c.status === 'sending' ? (
                            <>
                              {k('progress', { sent: n(c.sent + c.failed), total: n(c.total) })}
                              <span
                                className={nl.progress}
                                role="progressbar"
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={pct}
                                aria-label={k('colProgress')}
                              >
                                <span className={nl.progressFill} style={{ width: `${pct}%` }} />
                              </span>
                            </>
                          ) : (
                            k('counts', { sent: n(c.sent), failed: n(c.failed) })
                          )}
                        </td>
                        <td className={styles.muted}>{formatDateTime(c.sentAt ?? c.updatedAt, language)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
