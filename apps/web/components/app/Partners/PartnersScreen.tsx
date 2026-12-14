'use client';

import React, { useRef, useState } from 'react';
import type { PartnerMeResponse, PartnerPayoutSetupResponse } from '@gensmart/shared';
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
import PartnerTermsCard from './PartnerTermsCard';
import PartnerDemoCard from './PartnerDemoCard';
import PartnerKit from './PartnerKit';
import PartnerClients from './PartnerClients';
import PartnerMovements from './PartnerMovements';
import PartnerCalculator from './PartnerCalculator';
import PartnerResources from './PartnerResources';
import PartnerSupport from './PartnerSupport';
import PartnerPayouts from './PartnerPayouts';
import { homePayoutNotice } from './payoutFormat';
import { partnerView } from './partnersFormat';
import styles from './PartnersScreen.module.css';

/** web-85: las pestañas del panel aprobado (web-86: Pagos). */
const TABS = ['home', 'clients', 'commissions', 'payouts', 'resources', 'support'] as const;
type PartnerTab = (typeof TABS)[number];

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
  const [tab, setTab] = useState<PartnerTab>('home');
  // web-86: documento fiscal y método de pago (el aviso de Inicio y la pestaña Pagos)
  const approved = view === 'approved';
  const payout = useApiData<PartnerPayoutSetupResponse>(approved ? '/api/partners/me/payout-setup' : null);
  const payoutNotice = payout.data ? homePayoutNotice(payout.data.blockers) : null;
  const goTo = (next: PartnerTab) => {
    setTab(next);
    requestAnimationFrame(() => tabRefs.current[next]?.focus());
  };
  const tabRefs = useRef<Partial<Record<PartnerTab, HTMLButtonElement | null>>>({});

  function onTabKey(e: React.KeyboardEvent) {
    const i = TABS.indexOf(tab);
    let next: PartnerTab | undefined;
    if (e.key === 'ArrowRight') next = TABS[(i + 1) % TABS.length];
    else if (e.key === 'ArrowLeft') next = TABS[(i - 1 + TABS.length) % TABS.length];
    else if (e.key === 'Home') next = TABS[0];
    else if (e.key === 'End') next = TABS[TABS.length - 1];
    if (!next) return;
    e.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  }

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
          <>
            <div className={styles.tabs} role="tablist" aria-label={t('partners.tabs.label')} onKeyDown={onTabKey}>
              {TABS.map((id) => (
                <button
                  key={id}
                  ref={(el) => {
                    tabRefs.current[id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`partners-tabbtn-${id}`}
                  aria-selected={tab === id}
                  aria-controls={`partners-tab-${id}`}
                  tabIndex={tab === id ? 0 : -1}
                  className={styles.tab}
                  onClick={() => setTab(id)}
                >
                  {t(`partners.tabs.${id}`)}
                </button>
              ))}
            </div>
            <div role="tabpanel" id={`partners-tab-${tab}`} aria-labelledby={`partners-tabbtn-${tab}`} className={styles.panel}>
              {tab === 'home' && payoutNotice && (
                <div className={styles.notice}>
                  <Notice
                    kind={payoutNotice.kind}
                    action={
                      <button type="button" className={styles.linkButton} onClick={() => goTo('payouts')}>
                        {t('partners.payout.home.cta')}
                      </button>
                    }
                  >
                    <strong>{t(`partners.payout.home.${payoutNotice.key}.title`)}</strong> {t(`partners.payout.home.${payoutNotice.key}.text`)}
                    {payoutNotice.extra > 0 && <> {t('partners.payout.home.more', { count: payoutNotice.extra })}</>}
                  </Notice>
                </div>
              )}
              {tab === 'home' && (
                <div className={styles.grid}>
                  <div className={styles.col}>
                    <PartnerLinkCard code={data.partner.code} />
                    <PartnerStats
                      month={data.dashboard.month}
                      prevMonth={data.dashboard.prevMonth}
                      total={data.dashboard.total}
                      clicksByDay={data.dashboard.clicksByDay}
                    />
                  </div>
                  <div className={styles.col}>
                    <PartnerDemoCard demo={data.dashboard.demoAgent} formatDate={fmtDate} onChanged={reload} />
                    <PartnerTermsCard tier={data.partner.tier} terms={data.partner.terms} />
                    <PartnerCalculator terms={data.partner.terms} />
                    <p className={styles.help}>{t('partners.help.selfReferral')}</p>
                  </div>
                </div>
              )}
              {tab === 'clients' && <PartnerClients formatDate={fmtDate} />}
              {tab === 'commissions' && <PartnerMovements code={data.partner.code} formatDate={fmtDate} formatDay={fmtDay} />}
              {tab === 'payouts' && <PartnerPayouts setup={payout.data} error={payout.error} reload={payout.reload} formatDate={fmtDate} />}
              {tab === 'resources' && (
                <div className={styles.grid}>
                  <PartnerKit code={data.partner.code} />
                  <PartnerResources />
                </div>
              )}
              {tab === 'support' && (
                <div className={styles.col}>
                  <PartnerSupport code={data.partner.code} />
                  <p className={styles.help}>
                    {t('partners.help.text')} <a className={styles.link} href={contactHref}>{t('partners.help.link')}</a>
                  </p>
                  <p className={styles.help}>{t('partners.help.selfReferral')}</p>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
