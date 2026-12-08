'use client';

import type { CSSProperties } from 'react';
import { ArrowRight } from 'lucide-react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import { SITE_ANNOUNCEMENT, announcementCopy, promoGateScript, type SiteAnnouncement } from '@/lib/site-announcement';
import { usePromoGate } from './usePromoGate';
import { promoRegisterHref } from '@/lib/site-links';
import { isSiteLanguage } from '@/lib/site-routes';
import Container from '../Container';
import SiteLink from '../SiteLink';
import { christmasDisplay } from '@/app/fonts/christmas';
import styles from './AnnounceBar.module.css';
import { track } from '@/lib/analytics';

const BAR_ID = 'gs-announce';

/**
 * Copos (web-66b): posición, tamaño (px), duración y retraso (s), deriva (px), opacidad y, con movimiento
 * reducido, la altura donde quedan quietos (px). Variados a mano para que no caigan en fila.
 */
const FLAKES: ReadonlyArray<readonly [x: string, size: number, dur: number, delay: number, drift: number, opacity: number, stillY: number]> = [
  ['4%', 4, 7.5, 0, 10, 0.7, 8],
  ['13%', 3, 9.8, 2.4, -8, 0.55, 28],
  ['22%', 5, 8.6, 4.1, 12, 0.6, 16],
  ['31%', 3, 11.2, 1.2, -6, 0.5, 34],
  ['42%', 4, 9.1, 5.6, 8, 0.45, 6],
  ['58%', 3, 10.4, 3.3, -10, 0.45, 30],
  ['69%', 5, 8.2, 0.8, 6, 0.6, 12],
  ['78%', 3, 12.0, 6.2, -12, 0.55, 26],
  ['87%', 4, 9.4, 2.0, 9, 0.65, 18],
  ['95%', 3, 10.8, 4.8, -7, 0.6, 36],
];

/**
 * Barra de anuncio (web-66/66b): sale de `SITE_ANNOUNCEMENT` y solo se ve con código y entre `startsAt` y
 * `endsAt`. Las páginas del sitio son estáticas: va en el HTML si hay código y no terminó, un script en línea
 * la oculta antes del primer pintado mientras no esté vigente y React la quita o la deja (`usePromoGate`).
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
      <div className={styles.snow} aria-hidden="true">
        {FLAKES.map(([x, size, dur, delay, drift, opacity, stillY]) => (
          <span
            key={x}
            className={styles.flake}
            // Valores dinámicos mínimos de cada copo (variables CSS)
            style={
              {
                '--x': x,
                '--s': `${size}px`,
                '--d': `${dur}s`,
                '--delay': `-${delay}s`,
                '--drift': `${drift}px`,
                '--o': opacity,
                '--still-y': `${stillY}px`,
              } as CSSProperties
            }
          />
        ))}
      </div>
      <Container className={styles.inner}>
        <span className={`${styles.tag} ${christmasDisplay.className}`}>{copy.tag}</span>
        <span className={styles.text}>{copy.text}</span>
        <span className={styles.until}>
          <span className={styles.dot} aria-hidden="true">· </span>
          {copy.until}
        </span>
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
      </Container>
    </div>
  );
}
