'use client';

import React, { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { SITE_TRIAL_DAYS } from '@/components/site/siteTrial';
import { PARTNER_KIT_ITEMS, partnerLink, type PartnerKitItem } from './partnersFormat';
import styles from './PartnerKit.module.css';

type KitLang = 'es' | 'en';

function CopyText({ value, label }: { value: string; label: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(id);
  }, [copied]);
  return (
    <button
      type="button"
      className={styles.copy}
      aria-label={label}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => setCopied(true)).catch(() => undefined);
      }}
    >
      {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      <span aria-live="polite">{copied ? t('partners.link.copied') : t('partners.link.copy')}</span>
    </button>
  );
}

/**
 * web-65: "Textos listos para copiar" (lo que promete la tarjeta del sitio): mensaje de WhatsApp, correo,
 * publicación en redes y una línea para la bio, en español e inglés (sin importar el idioma de la
 * plataforma), con el enlace del socio ya puesto. Los días de prueba salen de `SITE_TRIAL_DAYS`.
 */
export default function PartnerKit({ code }: { code: string }) {
  const { t, language } = useTranslation();
  const [lang, setLang] = useState<KitLang>(language === 'en' ? 'en' : 'es');
  // web-79: el enlace en el idioma de los textos (invitación en español o en inglés)
  const link = partnerLink(code, lang);
  const text = (item: PartnerKitItem) => t(`partners.kit.texts.${lang}.${item}`, { link, days: SITE_TRIAL_DAYS });

  return (
    <section className={styles.card} aria-labelledby="partners-kit-title">
      <div className={styles.head}>
        <h2 id="partners-kit-title" className={styles.title}>{t('partners.kit.title')}</h2>
        <div className={styles.langs} role="group" aria-label={t('partners.kit.langLabel')}>
          {(['es', 'en'] as const).map((l) => (
            <button key={l} type="button" className={styles.lang} aria-pressed={lang === l} onClick={() => setLang(l)}>
              {t(`partners.kit.lang.${l}`)}
            </button>
          ))}
        </div>
      </div>
      <p className={styles.hint}>{t('partners.kit.hint')}</p>
      <ul className={styles.items}>
        {PARTNER_KIT_ITEMS.map((item) => {
          const value = text(item);
          return (
            <li key={item} className={styles.item}>
              <div className={styles.itemHead}>
                <h3 className={styles.itemTitle}>{t(`partners.kit.items.${item}`)}</h3>
                <CopyText value={value} label={t('partners.kit.copyLabel', { item: t(`partners.kit.items.${item}`) })} />
              </div>
              <p className={styles.text} lang={lang}>{value}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
