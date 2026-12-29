'use client';

import Image from 'next/image';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import styles from './Feature.module.css';

const H = 'site.productCoexistence.hero';

/** Captura de la Bandeja en el idioma de la página. Va en el hero: es el LCP, con `priority`. */
export default function InboxShot() {
  const { t, language } = useSiteTranslation();
  return (
    <figure className={styles.figure}>
      <Image
        src={`/site/img/app/bandeja-gensmart-${language}.webp`}
        alt={t(`${H}.imageAlt`)}
        width={2880}
        height={1800}
        sizes="(max-width: 1200px) 100vw, 1136px"
        priority
        className={styles.shot}
      />
      <figcaption className={styles.caption}>{t(`${H}.caption`)}</figcaption>
    </figure>
  );
}
