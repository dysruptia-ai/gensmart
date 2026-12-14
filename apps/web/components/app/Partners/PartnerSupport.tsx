'use client';

import React, { useState } from 'react';
import { MessageCircle, Send } from 'lucide-react';
import { PARTNER_SUPPORT_SUBJECTS, type PartnerSupportSubject } from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { AppButton, Notice } from '..';
import { supportWhatsappHref } from './partnersFormat';
import styles from './PartnerPanel.module.css';

/** web-85: número de WhatsApp de soporte. No había uno en el repo: sin la variable, no hay botón. */
const SUPPORT_WHATSAPP = process.env['NEXT_PUBLIC_SUPPORT_WHATSAPP'];

/** Soporte del panel: asunto y mensaje que llegan a hello@gensmart.co con el código del socio. */
export default function PartnerSupport({ code }: { code: string }) {
  const { t } = useTranslation();
  const [subject, setSubject] = useState<PartnerSupportSubject>('attribution');
  const [message, setMessage] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');
  const wa = supportWhatsappHref(SUPPORT_WHATSAPP, t('partners.support.whatsappText', { code }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (message.trim().length < 10) {
      setError(t('partners.support.tooShort'));
      return;
    }
    setState('sending');
    setError('');
    try {
      await api.post('/api/partners/me/support', { subject, message: message.trim() });
      setState('sent');
      setMessage('');
    } catch (err) {
      setState('idle');
      setError(err instanceof ApiError && err.status === 429 ? t('partners.support.tooMany') : t('partners.support.error'));
    }
  }

  return (
    <section className={styles.card} aria-labelledby="partners-support-title">
      <h2 id="partners-support-title" className={styles.title}>{t('partners.support.title')}</h2>
      <p className={styles.lead}>{t('partners.support.lead')}</p>
      {state === 'sent' && <Notice kind="success">{t('partners.support.sent')}</Notice>}
      <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
        <label className={styles.field}>
          {t('partners.support.subject')}
          <select className={styles.select} value={subject} onChange={(e) => setSubject(e.target.value as PartnerSupportSubject)}>
            {PARTNER_SUPPORT_SUBJECTS.map((s) => (
              <option key={s} value={s}>{t(`partners.support.subjects.${s}`)}</option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          {t('partners.support.message')}
          <textarea
            className={styles.textarea}
            value={message}
            maxLength={4000}
            aria-invalid={!!error || undefined}
            aria-describedby="partners-support-hint"
            onChange={(e) => {
              setMessage(e.target.value);
              if (state === 'sent') setState('idle');
            }}
          />
          <span id="partners-support-hint" className={styles.sub}>{t('partners.support.messageHint')}</span>
        </label>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.actions}>
          <AppButton type="submit" size="sm" fullWidth={false} loading={state === 'sending'}>
            <Send size={14} aria-hidden="true" />
            {state === 'sending' ? t('partners.support.sending') : t('partners.support.send')}
          </AppButton>
          {wa && (
            <a className={styles.pill} href={wa} target="_blank" rel="noopener noreferrer">
              <MessageCircle size={14} aria-hidden="true" />
              {t('partners.support.whatsapp')}
            </a>
          )}
        </div>
      </form>
    </section>
  );
}
