'use client';

import React, { useState } from 'react';
import { Bot, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';
import type { PartnerDemoAgentView } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { useNow } from '../Inbox/useInboxEnv';
import { AppButton, AppButtonLink, Notice } from '..';
import DemoResetButton from './DemoResetButton';
import { formatCount } from '../Billing/billingFormat';
import { demoResetAvailableAt } from './partnersFormat';
import styles from './PartnerDemoCard.module.css';

interface PartnerDemoCardProps {
  demo: PartnerDemoAgentView | null;
  formatDate: (iso: string) => string;
  onChanged: () => void;
}

/**
 * web-65: el agente de demo del socio (uno, con las funciones de Pro y sus propios topes). Sin crear →
 * "Crear mi agente de demo" (el asistente de siempre); creado → abrirlo, su uso del mes y "Limpiar datos
 * de la demo" (una vez al día, con confirmación).
 */
export default function PartnerDemoCard({ demo, formatDate, onChanged }: PartnerDemoCardProps) {
  const now = useNow(60000);
  const { t, language } = useTranslation();
  const [done, setDone] = useState(false);
  // web-85: "Actualizar conocimiento" (inicio y precios del sitio, sin borrar nada)
  const [kb, setKb] = useState<{ busy: boolean; msg: string; kind: 'success' | 'error' } | null>(null);

  async function refreshKnowledge(agentId: string) {
    setKb({ busy: true, msg: '', kind: 'success' });
    try {
      const r = await api.post<{ added: string[] }>(`/api/partners/demo/${encodeURIComponent(agentId)}/knowledge`, {});
      setKb({
        busy: false,
        kind: 'success',
        msg: r.added.length ? t('partners.demo.refreshDone', { count: r.added.length }) : t('partners.demo.refreshNone'),
      });
    } catch {
      setKb({ busy: false, kind: 'error', msg: t('partners.demo.refreshError') });
    }
  }
  const n = (v: number) => formatCount(v, language);
  const nextAt = demo ? demoResetAvailableAt(demo.resetAt, now) : null;

  return (
    <section className={styles.card} aria-labelledby="partners-demo-title">
      <div className={styles.head}>
        <Bot size={18} aria-hidden="true" className={styles.icon} />
        <h2 id="partners-demo-title" className={styles.title}>{t('partners.demo.title')}</h2>
      </div>
      <p className={styles.text}>{t('partners.demo.text')}</p>

      {!demo ? (
        <div className={styles.actions}>
          <AppButtonLink href="/dashboard/agents/new?partnerDemo=1" size="sm" fullWidth={false}>
            {t('partners.demo.create')}
          </AppButtonLink>
        </div>
      ) : (
        <>
          <dl className={styles.rows}>
            <div className={styles.row}>
              <dt>{t('partners.demo.agent')}</dt>
              <dd>
                {demo.name}
                {demo.status === 'draft' && <span className={styles.draft}> · {t('partners.demo.draft')}</span>}
              </dd>
            </div>
            <div className={styles.row}>
              <dt>{t('partners.demo.messages')}</dt>
              <dd>{t('partners.demo.usage', { used: n(demo.messagesUsed), limit: n(demo.messagesLimit) })}</dd>
            </div>
            <div className={styles.row}>
              <dt>{t('partners.demo.contacts')}</dt>
              <dd>{t('partners.demo.usage', { used: n(demo.contacts), limit: n(demo.contactsLimit) })}</dd>
            </div>
          </dl>
          {done && <Notice kind="success">{t('partners.demo.resetDone')}</Notice>}
          {kb?.msg && <Notice kind={kb.kind}>{kb.msg}</Notice>}
          <div className={styles.actions}>
            <AppButtonLink href={`/dashboard/agents/${encodeURIComponent(demo.id)}`} size="sm" fullWidth={false}>
              {t('partners.demo.open')}
            </AppButtonLink>
            <DemoResetButton
              agentId={demo.id}
              agentName={demo.name}
              resetAt={demo.resetAt}
              formatDate={formatDate}
              onDone={() => {
                setDone(true);
                onChanged();
              }}
            />
            <AppButton
              size="sm"
              variant="secondary"
              fullWidth={false}
              disabled={kb?.busy}
              title={t('partners.demo.refreshHint')}
              onClick={() => void refreshKnowledge(demo.id)}
            >
              <RefreshCw size={14} aria-hidden="true" />
              {kb?.busy ? t('partners.demo.refreshing') : t('partners.demo.refresh')}
            </AppButton>
          </div>
          {nextAt && <p className={styles.hint}>{t('partners.demo.resetNext', { date: formatDate(nextAt) })}</p>}
        </>
      )}
    </section>
  );
}
