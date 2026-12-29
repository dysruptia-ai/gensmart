'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import Container from '../../Container';
import Section from '../../Section';
import SectionHead from '../../SectionHead';
import type { FeaturePageId } from './featureData';
import styles from './Feature.module.css';

interface FeatureTableProps {
  id: FeaturePageId;
  count: number;
}

/** Tabla de dos columnas: requisito o regla, y su valor. */
export default function FeatureTable({ id, count }: FeatureTableProps) {
  const { t } = useSiteTranslation();
  const k = `site.${id}.table`;
  const headingId = `${id}-table`;
  return (
    <Section rhythm="l">
      <Container>
        <SectionHead title={<span id={headingId}>{t(`${k}.title`)}</span>} />
        <table className={styles.table} aria-labelledby={headingId}>
          <tbody>
            {Array.from({ length: count }, (_, i) => (
              <tr key={i}>
                <th scope="row">{t(`${k}.r${i + 1}`)}</th>
                <td>{t(`${k}.r${i + 1}Value`)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Container>
    </Section>
  );
}
