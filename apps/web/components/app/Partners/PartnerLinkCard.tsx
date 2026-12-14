'use client';

import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Download, MessageCircle } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { PARTNER_SELF_CODE_KEY, partnerLink, qrFileName, whatsappShareHref } from './partnersFormat';
import styles from './PartnerLinkCard.module.css';

const QR_OPTIONS = { margin: 2, errorCorrectionLevel: 'M' as const, color: { dark: '#0c1014', light: '#ffffff' } };

/** Descarga un archivo generado en el navegador. */
function download(href: string, name: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function CopyButton({ value, label }: { value: string; label: string }) {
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
 * Enlace y código con "Copiar", y el QR (generado en el navegador) en PNG y SVG. web-79: el enlace es la
 * invitación del socio; empieza en el idioma de la app y se puede cambiar a la otra versión (el QR la sigue).
 */
export default function PartnerLinkCard({ code }: { code: string }) {
  const { t, language } = useTranslation();
  const [linkLang, setLinkLang] = useState<'es' | 'en'>(language === 'en' ? 'en' : 'es');
  const link = partnerLink(code, linkLang);
  const [svg, setSvg] = useState('');

  // web-85: este navegador es del socio: su propia invitación no suma clics
  useEffect(() => {
    try {
      window.localStorage.setItem(PARTNER_SELF_CODE_KEY, code);
    } catch {
      /* sin localStorage: la API igual descarta el clic con la sesión */
    }
  }, [code]);

  useEffect(() => {
    let alive = true;
    void QRCode.toString(link, { ...QR_OPTIONS, type: 'svg' }).then((s) => alive && setSvg(s));
    return () => {
      alive = false;
    };
  }, [link]);

  const svgUrl = svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : '';

  return (
    <section className={styles.card} aria-labelledby="partners-link-title">
      <h2 id="partners-link-title" className={styles.title}>{t('partners.link.title')}</h2>
      <p className={styles.hint}>{t('partners.link.hint')}</p>
      <div className={styles.langs} role="group" aria-label={t('partners.link.langLabel')}>
        {(['es', 'en'] as const).map((l) => (
          <button key={l} type="button" className={styles.lang} aria-pressed={linkLang === l} onClick={() => setLinkLang(l)}>
            {t(`partners.kit.lang.${l}`)}
          </button>
        ))}
      </div>
      <dl className={styles.rows}>
        <div className={styles.row}>
          <dt>{t('partners.link.linkLabel')}</dt>
          <dd>
            <code className={styles.value}>{link}</code>
            <CopyButton value={link} label={t('partners.link.copyLink')} />
            <a
              className={styles.copy}
              href={whatsappShareHref(t('partners.link.whatsappText', { link }))}
              target="_blank"
              rel="noopener noreferrer"
            >
              <MessageCircle size={15} aria-hidden="true" />
              {t('partners.link.whatsapp')}
            </a>
          </dd>
        </div>
        <div className={styles.row}>
          <dt>{t('partners.link.codeLabel')}</dt>
          <dd><code className={styles.value}>{code}</code><CopyButton value={code} label={t('partners.link.copyCode')} /></dd>
        </div>
      </dl>
      <div className={styles.qr}>
        <div className={styles.qrImage}>
          {/* eslint-disable-next-line @next/next/no-img-element -- QR generado en el navegador (data URL) */}
          {svgUrl && <img src={svgUrl} alt={t('partners.link.qrAlt')} width={132} height={132} />}
        </div>
        <div className={styles.qrActions}>
          <span className={styles.qrLabel}>{t('partners.link.qr')}</span>
          <div className={styles.qrButtons}>
            <button
              type="button"
              className={styles.copy}
              aria-label={`${t('partners.link.download')} PNG`}
              onClick={() => {
                void QRCode.toDataURL(link, { ...QR_OPTIONS, width: 1024 }).then((url) => download(url, qrFileName(code, 'png')));
              }}
            >
              <Download size={15} aria-hidden="true" />
              {t('partners.link.downloadPng')}
            </button>
            <button
              type="button"
              className={styles.copy}
              aria-label={`${t('partners.link.download')} SVG`}
              disabled={!svgUrl}
              onClick={() => download(svgUrl, qrFileName(code, 'svg'))}
            >
              <Download size={15} aria-hidden="true" />
              {t('partners.link.downloadSvg')}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
