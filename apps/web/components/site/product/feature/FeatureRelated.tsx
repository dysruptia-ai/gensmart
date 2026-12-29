'use client';

import { ArrowRight } from 'lucide-react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import Container from '../../Container';
import Section from '../../Section';
import SiteLink from '../../SiteLink';
import { cx } from '../ProductSubpage/cx';
import { RELATED_CARDS, type FeaturePageId } from './featureData';
import styles from './Feature.module.css';

interface FeatureRelatedProps {
  id: FeaturePageId;
}

/** "Sigue con": las otras páginas del tema y sus guías. */
export default function FeatureRelated({ id }: FeatureRelatedProps) {
  const { t } = useSiteTranslation();
  const k = 'site.productRelated';
  return (
    <Section rhythm="m">
      <Container>
        <h2 className={cx('h2')}>{t(`${k}.title`)}</h2>
        <ul className={styles.related}>
          {RELATED_CARDS.filter((card) => card.to !== id).map((card) => (
            <li key={card.to}>
              <SiteLink to={card.to} className={styles.relatedLink}>
                <span className={styles.relatedKind}>
                  {t(card.to.startsWith('doc-') ? 'site.docs.types.guide' : 'site.crumbs.product')}
                </span>
                <strong>{t(`${k}.${card.text}.title`)}</strong>
                <span className={styles.relatedDesc}>{t(`${k}.${card.text}.desc`)}</span>
                <ArrowRight size={18} aria-hidden="true" />
              </SiteLink>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}
