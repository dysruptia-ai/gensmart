'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import Container from '../../Container';
import Section from '../../Section';
import SectionHead from '../../SectionHead';
import { TEXT_LINKS } from './featureData';
import LinkedText from './LinkedText';
import styles from './Feature.module.css';

interface FeatureMatrixProps {
  id: 'productWhatsappChatbot' | 'productWhatsappApi';
  count: number;
  /** La primera columna también lleva encabezado. */
  firstHeader?: boolean;
  /** Párrafo y fuente debajo de la tabla. */
  notes?: boolean;
}

const COLUMNS = [1, 2] as const;

/** Tabla con encabezados y dos columnas de datos. En móvil cada dato repite el nombre de su columna. */
export default function FeatureMatrix({ id, count, firstHeader = false, notes = false }: FeatureMatrixProps) {
  const { t } = useSiteTranslation();
  const k = `site.${id}.table`;
  const headingId = `${id}-table`;
  return (
    <Section rhythm="l">
      <Container>
        <SectionHead title={<span id={headingId}>{t(`${k}.title`)}</span>} lead={t(`${k}.lead`)} />
        <table className={`${styles.table} ${styles.matrix}`} aria-labelledby={headingId}>
          <thead>
            <tr>
              {firstHeader ? <th scope="col">{t(`${k}.h0`)}</th> : <td />}
              {COLUMNS.map((c) => (
                <th key={c} scope="col">
                  {t(`${k}.h${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: count }, (_, i) => (
              <tr key={i}>
                <th scope="row">{t(`${k}.r${i + 1}`)}</th>
                {COLUMNS.map((c) => (
                  <td key={c}>
                    <span className={styles.cellLabel} aria-hidden="true">
                      {t(`${k}.h${c}`)}
                    </span>
                    {t(`${k}.r${i + 1}c${c}`)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {notes ? (
          <>
            <p className={styles.outro}>
              <LinkedText text={t(`${k}.text`)} links={TEXT_LINKS[id]} />
            </p>
            <p className={styles.note}>
              <LinkedText text={t(`${k}.source`)} links={TEXT_LINKS[id]} />
            </p>
          </>
        ) : null}
      </Container>
    </Section>
  );
}
