'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import Container from '../../Container';
import Section from '../../Section';
import SectionHead from '../../SectionHead';
import { TEXT_LINKS } from './featureData';
import FeatureTabs from './FeatureTabs';
import InboxPreview from './InboxPreview';
import LinkedText from './LinkedText';
import styles from './Feature.module.css';

const K = 'site.productWhatsappChatbot.flow';

/** "Tu agente en WhatsApp, en tres pasos", con los enlaces a la herramienta de link y a la API. */
export default function ChatbotFlow() {
  const { t } = useSiteTranslation();
  const title = t(`${K}.title`);
  return (
    <Section rhythm="l">
      <Container>
        <SectionHead title={title} lead={t(`${K}.lead`)} />
        <FeatureTabs
          k={K}
          label={title}
          panels={[{ rows: 4, checks: [3, 4], bar: true }, { rows: 4, checks: [4] }, { node: <InboxPreview /> }]}
        />
        {(['text1', 'text2'] as const).map((key) => (
          <p key={key} className={styles.outro}>
            <LinkedText text={t(`${K}.${key}`)} links={TEXT_LINKS.productWhatsappChatbot} />
          </p>
        ))}
      </Container>
    </Section>
  );
}
