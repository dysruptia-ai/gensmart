'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import Container from '../../Container';
import Section from '../../Section';
import SectionHead from '../../SectionHead';
import { TEXT_LINKS } from './featureData';
import LinkedText from './LinkedText';
import styles from './Feature.module.css';

interface FeatureStepsProps {
  id: Exclude<keyof typeof TEXT_LINKS, 'productWhatsappChatbot' | 'productWhatsappApi'>;
  count: number;
}

/** Pasos numerados y, debajo, los enlaces a la guía y al artículo. */
export default function FeatureSteps({ id, count }: FeatureStepsProps) {
  const { t } = useSiteTranslation();
  const k = `site.${id}.steps`;
  return (
    <Section surface="alt" rhythm="l">
      <Container>
        <SectionHead title={t(`${k}.title`)} />
        <ol className={styles.steps}>
          {Array.from({ length: count }, (_, i) => (
            <li key={i}>
              <span className={styles.n} aria-hidden="true">
                {i + 1}
              </span>
              <p>{t(`${k}.i${i + 1}`)}</p>
            </li>
          ))}
        </ol>
        <p className={styles.outro}>
          <LinkedText text={t(`${k}.outro`)} links={TEXT_LINKS[id]} />
        </p>
      </Container>
    </Section>
  );
}
