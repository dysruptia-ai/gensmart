'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import Container from '../../Container';
import { trialPlanNames } from '../../pricing/pricingData';
import Section from '../../Section';
import SiteButton from '../../SiteButton';
import { subpageValues } from '../ProductSubpage/subpageData';
import { cx } from '../ProductSubpage/cx';
import { TEXT_LINKS } from './featureData';
import LinkedText from './LinkedText';
import styles from './Feature.module.css';

interface FeaturePlansProps {
  id: Exclude<keyof typeof TEXT_LINKS, 'productWhatsappApi'>;
}

/** "Planes y prueba gratis": qué planes incluyen la función, con enlace a Precios y el registro. */
export default function FeaturePlans({ id }: FeaturePlansProps) {
  const { t, language } = useSiteTranslation();
  const k = `site.${id}.plans`;
  return (
    <Section surface="alt" rhythm="m">
      <Container className={styles.plans}>
        <h2 className={cx('h2')}>{t(`${k}.title`)}</h2>
        <p className={styles.plansText}>
          <LinkedText text={t(`${k}.text`, { ...subpageValues(language), plans: trialPlanNames(t) })} links={TEXT_LINKS[id]} />
        </p>
        <div>
          <SiteButton to="register" size="lg">
            {t(`${k}.cta`)}
          </SiteButton>
        </div>
      </Container>
    </Section>
  );
}
