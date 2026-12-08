'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import PageHeader from '@/components/app/PageHeader/PageHeader';
import AppButton from '@/components/app/AppButton/AppButton';
import AdminPartnersTabs from './AdminPartnersTabs';
import { shortDate } from './adminFormat';
import type { AdminDirectoryProfile } from './AdminDirectoryProfile';
import styles from './Admin.module.css';
import ps from './AdminPartners.module.css';

/** web-65: fichas del directorio público (las migradas sin usuario y las de socios). */
export default function AdminDirectory() {
  const { t, language } = useTranslation();
  const [profiles, setProfiles] = useState<AdminDirectoryProfile[] | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    api
      .get<{ profiles: AdminDirectoryProfile[] }>('/api/admin/partners/directory')
      .then((r) => {
        setProfiles(r.profiles);
        setState('ready');
      })
      .catch(() => setState('error'));
  }, [reloadKey]);

  const visible = (p: AdminDirectoryProfile) => p.published && (!p.partnerId || p.partnerStatus === 'approved');

  return (
    <>
      <PageHeader title={t('admin.partners.directory.title')} subtitle={t('admin.partners.directory.subtitle')} />
      <div className={styles.body}>
        <AdminPartnersTabs active="directory" />
        <div className={ps.actions}>
          <Link href="/admin/partners/directory/new" className={styles.ghostBtn}>
            <Plus size={15} aria-hidden="true" /> {t('admin.partners.directory.new')}
          </Link>
        </div>
        <section className={`${styles.card} ${styles.cardFlush}`} aria-label={t('admin.partners.directory.title')} aria-busy={state === 'loading'}>
          {state === 'loading' && !profiles ? (
            <div className={styles.center}><Spinner size="md" /></div>
          ) : state === 'error' ? (
            <div className={styles.empty} role="alert">
              <p>{t('admin.common.loadError')}</p>
              <AppButton size="sm" variant="secondary" onClick={() => setReloadKey((k) => k + 1)}>{t('admin.common.retry')}</AppButton>
            </div>
          ) : !profiles || profiles.length === 0 ? (
            <p className={styles.empty}>{t('admin.partners.directory.empty')}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{t('admin.partners.directory.colName')}</th>
                    <th scope="col">{t('admin.partners.directory.colPartner')}</th>
                    <th scope="col">{t('admin.partners.directory.colState')}</th>
                    <th scope="col" className={styles.num}>{t('admin.partners.directory.colOrder')}</th>
                    <th scope="col">{t('admin.partners.directory.colUpdated')}</th>
                  </tr>
                </thead>
                <tbody>
                  {profiles.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <Link href={`/admin/partners/directory/${p.id}`} className={styles.rowLink}>
                          {p.name}
                          <span className={styles.slug}>{p.url}</span>
                        </Link>
                      </td>
                      <td>
                        {p.partnerId ? (
                          <Link className={styles.rowLink} href={`/admin/partners/${p.partnerId}`}>{p.partnerName}</Link>
                        ) : (
                          <span className={styles.muted}>{t('admin.partners.directory.noUser')}</span>
                        )}
                      </td>
                      <td>
                        <span className={`${styles.pill} ${styles[visible(p) ? 'tone_ok' : 'tone_neutral']}`}>
                          {t(visible(p) ? 'admin.partners.directory.published' : p.published ? 'admin.partners.directory.hidden' : 'admin.partners.directory.draft')}
                        </span>
                      </td>
                      <td className={styles.num}>{p.sortOrder}</td>
                      <td className={styles.muted}>{shortDate(p.updatedAt, language)}</td>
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
