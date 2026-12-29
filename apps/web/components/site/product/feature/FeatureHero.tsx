'use client';

import type { ReactNode } from 'react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import { trialPlanNames } from '../../pricing/pricingData';
import SubpageHero from '../ProductSubpage/SubpageHero';
import { subpageValues } from '../ProductSubpage/subpageData';
import type { FeaturePageId } from './featureData';
import styles from './Feature.module.css';

interface FeatureHeroProps {
  id: FeaturePageId;
  /** La página tiene un tramo del `h1` después del resaltado. */
  titleAfter?: boolean;
  /** Imagen o maqueta debajo del texto. */
  children?: ReactNode;
}

export default function FeatureHero({ id, titleAfter = false, children }: FeatureHeroProps) {
  const { t, language } = useSiteTranslation();
  const h = `site.${id}.hero`;
  return (
    <SubpageHero
      id={id}
      size="default"
      className={styles.hero}
      title={{
        before: t(`${h}.titleBefore`),
        accent: t(`${h}.titleAccent`),
        after: titleAfter ? t(`${h}.titleAfter`) : undefined,
      }}
      lead={t(`${h}.lead`)}
      primary={t(`${h}.primary`)}
      secondary={{ to: 'pricing', label: t(`${h}.secondary`) }}
      note={t(`${h}.note`, { ...subpageValues(language), plans: trialPlanNames(t) })}
      mock={children}
    />
  );
}
