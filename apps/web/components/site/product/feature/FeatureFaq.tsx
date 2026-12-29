'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import { track } from '@/lib/analytics';
import FaqSection from '../../FaqSection';
import SiteButton from '../../SiteButton';
import { featureFaqItems, type FeaturePageId } from './featureData';

interface FeatureFaqProps {
  id: FeaturePageId;
  /** A dónde lleva "Hablar con el equipo": Contacto o el WhatsApp de GenSmart. */
  help?: 'contact' | 'whatsapp';
}

/** Mismo texto que el JSON-LD `FAQPage` de la página (`featureFaqItems`). */
export default function FeatureFaq({ id, help = 'contact' }: FeatureFaqProps) {
  const { t, language } = useSiteTranslation();
  const f = `site.${id}.faq`;
  return (
    <FaqSection
      headingId="faq-heading"
      kicker={t(`${f}.kicker`)}
      title={{ before: t(`${f}.titleBefore`), accent: t(`${f}.titleAccent`) }}
      help={{ before: t(`${f}.helpBefore`), accent: t(`${f}.helpAccent`), after: '' }}
      action={
        <SiteButton
          to={help}
          variant="ghost"
          onClick={help === 'whatsapp' ? () => track('whatsapp_click', { location: 'faq' }) : undefined}
        >
          {t(`${f}.cta`)}
        </SiteButton>
      }
      items={featureFaqItems(id, t, language)}
    />
  );
}
