'use client';

import React from 'react';
import type { PartnerMeResponse } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { getNavItem } from '@/lib/app-nav';
import { appSiteHref } from '@/lib/app-links';
import { AppButton, Notice } from '..';
import PageHeader from '../PageHeader/PageHeader';
import { useApiData } from '../useApiData';
import { useOrgInfo } from '../useOrgInfo';
import { formatOrgDate } from '../Billing/billingFormat';
import PartnerJoin from './PartnerJoin';
import PartnerLinkCard from './PartnerLinkCard';
import PartnerStats from './PartnerStats';
import PartnerCommissions from './PartnerCommissions';
import PartnerTermsCard from './PartnerTermsCard';
import PartnerDemoCard from './PartnerDemoCard';
import PartnerKit from './PartnerKit';
import PartnerPayouts from './PartnerPayouts';
import { partnerView } from './partnersFormat';
import styles from './PartnersScreen.module.css';

/**
 * Socios (web-64; web-65: agente de demo, pagos y kit de textos). El programa es del usuario: lo ve cualquier rol y también con la cuenta
 * suspendida (solo lectura). Sin solicitud → unirse; `applied` → en revisión; `rejected` /
 * `suspended` → aviso y contacto; `approved` → enlace, QR, resultados, comisiones y condiciones.
 */
export default function PartnersScreen() {
  const { t, language } = useTranslation();
  const org = useOrgInfo();
  const nav = getNavItem('partners');
  const { data, error, reload } = useApiData<PartnerMeResponse>('/api/partners/me');
  const view = partnerView(data, error);
  const contactHref = appSiteHref('partnerContact', language);
  const fmtDate = (iso: string) => formatOrgDate(iso, org?.timeZone, language);
  // Un día (AAAA-MM-DD) sin zona: la fecha de la transferencia tal cual la registró Admin
  const fmtDay = (day: string) => formatOrgDate(`${day}T12:00:00Z`, 'UTC', language);

  return (
    <>
      <PageHeader title={t(nav.labelKey)} subtitle={t(nav.subtitleKey)} />
      <div className={styles.body}>
        {view === 'loading' && <div className={styles.skeleton} aria-busy="true" />}

        {view === 'error' && (
          <Notice kind="error" action={<AppButton size="sm" variant="secondary" onClick={reload}>{t('partners.retry')}</AppButton>}>
            {t('partners.loadError')}
          </Notice>
        )}

        {view === 'join' && data && <PartnerJoin program={data.program} onApplied={reload} />}

        {view === 'applied' && data?.partner && (
          <Notice kind="info">
            <strong>{t('partners.applied.title')}</strong> {t('partners.applied.text', { date: fmtDate(data.partner.createdAt) })}
          </Notice>
        )}

        {(view === 'rejected' || view === 'suspended') && (
          <Notice kind="warning" action={<a className={styles.link} href={contactHref}>{t('partners.contact')}</a>}>
            <strong>{t(`partners.${view}.title`)}</strong> {t(`partners.${view}.text`)}
          </Notice>
        )}

        {view === 'approved' && data?.partner && 'dashboard' in data && data.dashboard && (
          <div className={styles.grid}>
            <div className={styles.col}>
              <PartnerLinkCard code={data.partner.code} />
              <PartnerDemoCard demo={data.dashboard.demoAgent} formatDate={fmtDate} onChanged={reload} />
              <PartnerStats month={data.dashboard.month} total={data.dashboard.total} />
              <PartnerTermsCard tier={data.partner.tier} terms={data.partner.terms} />
            </div>
            <div className={styles.col}>
              <PartnerCommissions totals={data.dashboard.totals} commissions={data.dashboard.commissions} formatDate={fmtDate} />
              <PartnerPayouts payouts={data.dashboard.payouts} formatDay={fmtDay} />
              <PartnerKit code={data.partner.code} />
              <p className={styles.help}>
                {t('partners.help.text')} <a className={styles.link} href={contactHref}>{t('partners.help.link')}</a>
              </p>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
