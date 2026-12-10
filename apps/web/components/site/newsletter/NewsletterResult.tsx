'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import { blogNewsletterHref } from '@/lib/site-links';
import type { SiteLanguage } from '@/lib/site-routes';
import type { Crumb } from '../Breadcrumbs/crumbs';
import PageHero from '../PageHero';
import SiteButton from '../SiteButton';
import styles from './NewsletterResult.module.css';
import { track } from '@/lib/analytics';
import { markUrlClean } from '@/lib/consent-store';

const API_BASE = process.env['NEXT_PUBLIC_API_URL'] ?? '';

export type NewsletterResultKind = 'confirm' | 'unsubscribe';

type State = 'loading' | 'confirmed' | 'expired' | 'invalid' | 'unsubscribed' | 'missing' | 'test' | 'error';

interface NewsletterResultProps {
  kind: NewsletterResultKind;
  lang: SiteLanguage;
  crumbs: readonly Crumb[];
}

/**
 * Resultado de confirmar o de darse de baja (web-63). Lee el token de la URL, lo quita de la barra
 * (no queda en el historial ni en el Referer) y llama a la API una sola vez.
 */
export default function NewsletterResult({ kind, lang, crumbs }: NewsletterResultProps) {
  const { t } = useSiteTranslation();
  const params = useSearchParams();
  // Sin token no hay nada que pedir: se sabe desde el primer render
  // web-77: el enlace de baja de la vista previa y de "Enviarme una prueba" trae `?test=1`, sin token
  const [state, setState] = useState<State>(() =>
    kind === 'unsubscribe' && params.get('test') === '1' && !params.get('token')
      ? 'test'
      : params.get('token')
        ? 'loading'
        : 'missing'
  );
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = params.get('token') ?? '';
    if (!token) return;
    window.history.replaceState(null, '', window.location.pathname);
    // web-67: sin token en la URL, ya se puede cargar GTM
    markUrlClean();
    fetch(`${API_BASE}/api/newsletter/${kind}?token=${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { state?: string };
        const s = data.state;
        if (s === 'confirmed' && kind === 'confirm') track('newsletter_confirmed');
        if (s === 'confirmed' || s === 'expired' || s === 'invalid' || s === 'unsubscribed') setState(s);
        else setState('error');
      })
      .catch(() => setState('error'));
  }, [kind, params]);

  const k = `site.newsletterPages.${kind}`;
  let title: string;
  let lead: string;
  let again = false;
  switch (state) {
    case 'loading':
      title = t(`${k}.loadingTitle`);
      lead = t('site.newsletterPages.loading');
      break;
    case 'confirmed':
      title = t(`${k}.confirmedTitle`);
      lead = t(`${k}.confirmedLead`);
      break;
    case 'expired':
      title = t(`${k}.expiredTitle`);
      lead = t(`${k}.expiredLead`);
      again = true;
      break;
    case 'unsubscribed':
      title = t(`${k}.doneTitle`);
      lead = `${t(`${k}.doneLead`)} ${t(`${k}.mistake`)}`;
      again = true;
      break;
    case 'invalid':
      title = t(`${k}.invalidTitle`);
      lead = t(`${k}.invalidLead`);
      again = kind === 'confirm';
      break;
    case 'test':
      title = t(`${k}.testTitle`);
      lead = t(`${k}.testLead`);
      break;
    case 'missing':
      title = t(`${k}.invalidTitle`);
      lead = t('site.newsletterPages.missing');
      break;
    default:
      title = t(`${k}.errorTitle`);
      lead = t('site.newsletterPages.network');
  }

  return (
    <PageHero
      crumbs={crumbs}
      title={{ before: title }}
      lead={
        <span className={styles.lead} role="status" aria-live="polite" aria-busy={state === 'loading'}>
          {lead}
        </span>
      }
      actions={
        state === 'loading' ? undefined : again ? (
          <>
            <SiteButton href={blogNewsletterHref(lang)}>{t('site.newsletterPages.subscribeAgain')}</SiteButton>
            <SiteButton to="blog" variant="ghost">
              {t('site.newsletterPages.toBlog')}
            </SiteButton>
          </>
        ) : (
          <SiteButton to="blog">{t('site.newsletterPages.toBlog')}</SiteButton>
        )
      }
    />
  );
}

/** Lo mismo en estado "cargando", sin leer la URL: el HTML estático ya trae su único `h1`. */
export function NewsletterResultLoading({ kind, crumbs }: Omit<NewsletterResultProps, 'lang'>) {
  const { t } = useSiteTranslation();
  return (
    <PageHero
      crumbs={crumbs}
      title={{ before: t(`site.newsletterPages.${kind}.loadingTitle`) }}
      lead={
        <span className={styles.lead} role="status" aria-live="polite" aria-busy="true">
          {t('site.newsletterPages.loading')}
        </span>
      }
    />
  );
}
