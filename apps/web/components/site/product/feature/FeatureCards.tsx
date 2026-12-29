'use client';

import { ArrowRight } from 'lucide-react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import type { SiteLinkKey } from '@/lib/site-links';
import Container from '../../Container';
import Section from '../../Section';
import SectionHead from '../../SectionHead';
import SiteLink from '../../SiteLink';
import type { FeaturePageId } from './featureData';
import styles from './Feature.module.css';

interface FeatureCardsProps {
  id: FeaturePageId;
  count: number;
  /** Destino de cada bloque, en orden (Canales). */
  links?: readonly SiteLinkKey[];
  /** Nota bajo los bloques (planes que incluyen la función). */
  note?: boolean;
}

/** Bloques de título y texto en dos columnas, con un enlace opcional. */
export default function FeatureCards({ id, count, links, note = false }: FeatureCardsProps) {
  const { t } = useSiteTranslation();
  const k = `site.${id}.cards`;
  return (
    <Section surface="alt" rhythm="l">
      <Container>
        <SectionHead title={t(`${k}.title`)} />
        <div className={styles.cards}>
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
