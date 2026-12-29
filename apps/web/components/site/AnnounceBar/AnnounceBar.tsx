'use client';

import { ArrowRight } from 'lucide-react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import { SITE_ANNOUNCEMENT, announcementCopy, promoGateScript, type SiteAnnouncement } from '@/lib/site-announcement';
import { usePromoGate } from './usePromoGate';
import { promoRegisterHref } from '@/lib/site-links';
import { isSiteLanguage } from '@/lib/site-routes';
import SiteLink from '../SiteLink';
import styles from './AnnounceBar.module.css';
import { track } from '@/lib/analytics';

const BAR_ID = 'gs-announce';

/**
 * Barra de anuncio (web-66/66b; diseño de web-107): sale de `SITE_ANNOUNCEMENT` y solo se ve con código y entre
 * `startsAt` y `endsAt`. Las páginas del sitio son estáticas: va en el HTML si hay código y no terminó, un script
 * en línea la oculta antes del primer pintado mientras no esté vigente y React la quita o la deja (`usePromoGate`).
 */
export default function AnnounceBar({ announcement = SITE_ANNOUNCEMENT }: { announcement?: SiteAnnouncement }) {
  const { t, language } = useSiteTranslation();
  const active = usePromoGate(announcement, BAR_ID);
  if (!active) return null;

  const copy = announcementCopy(announcement, isSiteLanguage(language) ? language : 'en');
  return (
    <div id={BAR_ID} className={styles.bar} role="region" aria-label={t('site.announce.region')} suppressHydrationWarning>
      <script
        // Corre al leer el HTML, antes del primer pintado
        dangerouslySetInnerHTML={{
          __html: promoGateScript(announcement, BAR_ID),
        }}
      />
      <div className={styles.promo}>
        <span className={styles.tag}>{copy.tag}</span>{' '}
        <span className={styles.percent}>{copy.percent}</span>
      </div>
      <div className={styles.offer}>
        <b className={styles.text}>{copy.offer}</b>
        <span>{copy.until}</span>
        <SiteLink
          href={promoRegisterHref(announcement.promoCode)}
          className={styles.link}
          title={copy.terms}
          onClick={() => track('promo_banner_click', { promo: announcement.promoCode.toLowerCase() })}
        >
          {copy.cta}
          <span className={styles.sr}> ({copy.terms})</span>
          <ArrowRight size={15} aria-hidden="true" />
        </SiteLink>
      </div>
    </div>
  );
}
