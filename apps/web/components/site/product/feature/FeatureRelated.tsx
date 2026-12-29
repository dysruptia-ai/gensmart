'use client';

import { ArrowRight } from 'lucide-react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import Container from '../../Container';
import Section from '../../Section';
import SiteLink from '../../SiteLink';
import { cx } from '../ProductSubpage/cx';
import { relatedCards, type FeaturePageId } from './featureData';
import styles from './Feature.module.css';

interface FeatureRelatedProps {
  id: FeaturePageId;
}

/** "Sigue con": las otras páginas del tema y sus guías. */
export default function FeatureRelated({ id }: FeatureRelatedProps) {
  const { t } = useSiteTranslation();
  return (
    <Section rhythm="m">
      <Container>
        <h2 className={cx('h2')}>{t('site.productRelated.title')}</h2>
        <ul className={styles.related}>
          {relatedCards(id).map((card) => (
            <li key={card.to}>
              <SiteLink to={card.to} className={styles.relatedLink}>
                <span className={styles.relatedKind}>
                  {t(card.to.startsWith('doc-') ? 'site.docs.types.guide' : 'site.crumbs.product')}
                </span>
                <strong>{t(`${card.text}.title`)}</strong>
                <span className={styles.relatedDesc}>{t(`${card.text}.desc`)}</span>
                <ArrowRight size={18} aria-hidden="true" />
              </SiteLink>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}
