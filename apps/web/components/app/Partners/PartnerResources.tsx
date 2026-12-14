'use client';

import React from 'react';
import { Download } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import styles from './PartnerPanel.module.css';

/** Los SVG del kit de marca que ya existen en public/brand (no se crean logos nuevos). */
const LOGOS = [
  { key: 'light', src: '/brand/assets/logo/gensmart-logo-color-fondo-claro.svg', dark: false },
  { key: 'dark', src: '/brand/assets/logo/gensmart-logo-color-fondo-oscuro.svg', dark: true },
  { key: 'mark', src: '/brand/assets/isotipo/gensmart-isotipo-verde.svg', dark: false },
] as const;

/**
 * web-85: Recursos. Kit de logos (claro, oscuro e isotipo) y el espacio de plantillas y guía de inicio,
 * que quedan en "Próximamente" hasta que existan los archivos.
 */
export default function PartnerResources() {
  const { t } = useTranslation();
  return (
    <section className={styles.card} aria-labelledby="partners-resources-title">
      <h2 id="partners-resources-title" className={styles.title}>{t('partners.resources.title')}</h2>
      <h3 className={styles.title}>{t('partners.resources.logos')}</h3>
      <p className={styles.lead}>{t('partners.resources.logosHint')}</p>
      <ul className={styles.logos}>
        {LOGOS.map((l) => (
          <li key={l.key} className={styles.logo}>
            <div className={`${styles.logoPreview} ${l.dark ? styles.logoPreviewDark : ''}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- SVG estático del kit de marca */}
              <img src={l.src} alt="" />
            </div>
            <span className={styles.logoName}>{t(`partners.resources.${l.key}`)}</span>
            <a className={styles.pill} href={l.src} download>
              <Download size={14} aria-hidden="true" />
              {t('partners.resources.download')}
            </a>
          </li>
        ))}
      </ul>
      {(['templates', 'guide'] as const).map((k) => (
        <div key={k} className={styles.soon}>
          <div>
            <h3 className={styles.title}>{t(`partners.resources.${k}`)}</h3>
            <p className={styles.lead}>{t(`partners.resources.${k}Hint`)}</p>
          </div>
          <span className={styles.soonBadge}>{t('partners.resources.soon')}</span>
        </div>
      ))}
    </section>
  );
}
