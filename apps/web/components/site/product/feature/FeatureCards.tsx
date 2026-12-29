'use client';

import { ArrowRight } from 'lucide-react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import type { SiteLinkKey } from '@/lib/site-links';
import Container from '../../Container';
import Section from '../../Section';
import type { SectionSurface } from '../../Section/Section';
import SectionHead from '../../SectionHead';
import SiteLink from '../../SiteLink';
import type { FeaturePageId } from './featureData';
import styles from './Feature.module.css';

interface FeatureCardsProps {
  id: FeaturePageId;
  count: number;
  /** Destino de cada bloque, en orden (Canales y chatbot de WhatsApp). */
  links?: readonly SiteLinkKey[];
  /** Nota bajo los bloques (planes que incluyen la función). */
  note?: boolean;
  /** Texto bajo el título. */
  lead?: boolean;
  columns?: 2 | 3;
  surface?: SectionSurface;
}

/** Bloques de título y texto en dos o tres columnas, con un enlace opcional. */
export default function FeatureCards({
  id,
  count,
  links,
  note = false,
  lead = false,
  columns = 2,
  surface = 'alt',
}: FeatureCardsProps) {
  const { t } = useSiteTranslation();
  const k = `site.${id}.cards`;
  return (
    <Section surface={surface} rhythm="l">
      <Container>
        <SectionHead title={t(`${k}.title`)} lead={lead ? t(`${k}.lead`) : undefined} />
        <div className={columns === 3 ? `${styles.cards} ${styles.three}` : styles.cards}>
          {Array.from({ length: count }, (_, i) => {
            const to = links?.[i];
            return (
              <article key={i} className={styles.card}>
                <h3 className={styles.h3}>{t(`${k}.c${i + 1}`)}</h3>
                <p className={styles.text}>{t(`${k}.c${i + 1}Text`)}</p>
                {to ? (
                  <SiteLink to={to} className={styles.more}>
                    {t(`${k}.c${i + 1}Link`)}
                    <ArrowRight size={18} aria-hidden="true" />
                  </SiteLink>
                ) : null}
              </article>
            );
          })}
        </div>
        {note ? <p className={styles.note}>{t(`${k}.note`)}</p> : null}
      </Container>
    </Section>
  );
}
