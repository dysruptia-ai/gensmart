'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import FaqSection from '../../FaqSection';
import SiteButton from '../../SiteButton';
import { featureFaqItems, type FeaturePageId } from './featureData';

interface FeatureFaqProps {
  id: FeaturePageId;
}

/** Mismo texto que el JSON-LD `FAQPage` de la página (`featureFaqItems`). */
export default function FeatureFaq({ id }: FeatureFaqProps) {
  const { t, language } = useSiteTranslation();
  const f = `site.${id}.faq`;
  return (
    <FaqSection
      headingId="faq-heading"
      kicker={t(`${f}.kicker`)}
      title={{ before: t(`${f}.titleBefore`), accent: t(`${f}.titleAccent`) }}
      help={{ before: t(`${f}.helpBefore`), accent: t(`${f}.helpAccent`), after: '' }}
      action={
        <SiteButton to="contact" variant="ghost">
          {t(`${f}.cta`)}
        </SiteButton>
      }
      items={featureFaqItems(id, t, language)}
    />
  );
}
