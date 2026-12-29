'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import CheckList from '../../CheckList';
import Container from '../../Container';
import Section from '../../Section';
import SectionHead from '../../SectionHead';
import { cx } from '../ProductSubpage/cx';
import type { FeaturePageId } from './featureData';
import styles from './Feature.module.css';

interface FeatureListProps {
  id: FeaturePageId;
  /** `same`: lo que incluye (con marcas). `know`: lo que conviene saber antes (viñetas). */
  group: 'same' | 'know';
  count: number;
}

export default function FeatureList({ id, group, count }: FeatureListProps) {
  const { t } = useSiteTranslation();
  const k = `site.${id}.${group}`;
  const items = Array.from({ length: count }, (_, i) => t(`${k}.i${i + 1}`));
  return (
    <Section rhythm="l">
      <Container>
        <SectionHead title={t(`${k}.title`)} />
        {group === 'same' ? (
          <CheckList items={items} size="md" className={styles.list} />
        ) : (
          <ul className={`${cx('plain')} ${styles.list}`}>
            {items.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        )}
      </Container>
    </Section>
  );
}
