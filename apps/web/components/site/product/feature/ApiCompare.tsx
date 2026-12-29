'use client';

import { Server, Smartphone } from 'lucide-react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import Container from '../../Container';
import Section from '../../Section';
import SectionHead from '../../SectionHead';
import { cx } from '../ProductSubpage/cx';
import styles from './WhatsappApi.module.css';

const K = 'site.productWhatsappApi.compare';
const OPTIONS = [
  { n: 1, items: 2, icon: Smartphone },
  { n: 2, items: 4, icon: Server },
] as const;

/** "App de WhatsApp Business o API: cuál necesitas". */
export default function ApiCompare() {
  const { t } = useSiteTranslation();
  return (
    <Section surface="alt" rhythm="l">
      <Container>
        <SectionHead title={t(`${K}.title`)} lead={t(`${K}.lead`)} />
        <div className={styles.compare}>
          {OPTIONS.map(({ n, items, icon: Icon }) => (
            <div key={n} className={n === 2 ? `${styles.option} ${styles.api}` : styles.option}>
              <Icon size={34} strokeWidth={1.6} aria-hidden="true" />
              <h3>{t(`${K}.c${n}`)}</h3>
              <ul className={cx('plain')}>
                {Array.from({ length: items }, (_, i) => (
                  <li key={i}>{t(`${K}.c${n}i${i + 1}`)}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Container>
    </Section>
  );
}
