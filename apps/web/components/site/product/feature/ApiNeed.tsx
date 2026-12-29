'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import Container from '../../Container';
import Section from '../../Section';
import SectionHead from '../../SectionHead';
import FeatureTabs from './FeatureTabs';
import styles from './WhatsappApi.module.css';

const K = 'site.productWhatsappApi.need';

/** "Qué necesitas para usar la API": los tres requisitos de Meta. */
export default function ApiNeed() {
  const { t } = useSiteTranslation();
  const title = t(`${K}.title`);
  return (
    <Section surface="alt" rhythm="l">
      <Container>
        <SectionHead title={title} />
        <FeatureTabs
          k={K}
          label={title}
          stacked
          panels={[
            { rows: 3, checks: [3] },
            { rows: 3, checks: [3] },
            { rows: 4, checks: [4] },
          ]}
        />
        <p className={styles.text}>{t(`${K}.text`)}</p>
      </Container>
    </Section>
  );
}
