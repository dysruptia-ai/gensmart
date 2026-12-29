'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import Container from '../../Container';
import Section from '../../Section';
import SectionHead from '../../SectionHead';
import SiteButton from '../../SiteButton';
import FeatureTabs from './FeatureTabs';
import InboxPreview from './InboxPreview';
import styles from './WhatsappApi.module.css';

const K = 'site.productWhatsappApi.flow';

/** "Cómo usar la API de WhatsApp Business con GenSmart": la conexión en tres pasos y los enlaces. */
export default function ApiFlow() {
  const { t } = useSiteTranslation();
  const title = t(`${K}.title`);
  return (
    <Section rhythm="l">
      <Container>
        <SectionHead title={title} />
        <p className={styles.text}>{t(`${K}.text1`)}</p>
        <p className={styles.text}>{t(`${K}.text2`)}</p>
        <p className={styles.lead}>{t(`${K}.lead`)}</p>
        <FeatureTabs
          k={K}
          label={title}
          stacked
          panels={[{ rows: 4, bar: true }, { rows: 3, checks: [3] }, { node: <InboxPreview /> }]}
        />
        <div className={styles.actions}>
          <SiteButton to="register" size="lg">
            {t(`${K}.primary`)}
          </SiteButton>
          <SiteButton to="productWhatsappChatbot" variant="ghost" size="lg">
            {t(`${K}.chatbot`)}
          </SiteButton>
          <SiteButton to="toolWhatsappLink" variant="ghost" size="lg">
            {t(`${K}.tool`)}
          </SiteButton>
        </div>
      </Container>
    </Section>
  );
}
