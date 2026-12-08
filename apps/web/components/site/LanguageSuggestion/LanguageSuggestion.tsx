'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { X } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { counterpart, isSiteLanguage, type SiteLanguage } from '@/lib/site-routes';
import styles from './LanguageSuggestion.module.css';
import { LANG_HINTS } from './langHint';
import { storageGet, storageSet } from '@/lib/safe-storage';

const DISMISS_KEY = 'gs_lang_hint_dismissed';

interface Suggestion {
  lang: SiteLanguage;
  path: string;
}

/**
 * Aviso descartable que sugiere la otra versión del sitio si el navegador está en ese idioma.
 * Nunca redirige y no se renderiza en el servidor.
 *
 * web-66c: flota abajo a la izquierda (`position: fixed`), sin ocupar espacio en el flujo: antes era una
 * barra bajo el header que aparecía ~650 ms después y empujaba la página ~45 px (CLS). No tapa la barra de
 * anuncio ni el header (van arriba) ni el botón del chat (abajo a la derecha). No toma el foco; se cierra
 * con el botón o con Esc (si no hay un diálogo abierto).
 */
export default function LanguageSuggestion() {
  const { language } = useLanguage();
  const pathname = usePathname();
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (storageGet(DISMISS_KEY) === '1') return;
    const browser = (navigator.languages?.[0] ?? navigator.language ?? '').slice(0, 2).toLowerCase();
    if (!isSiteLanguage(browser) || browser === language) return;
    const target = counterpart(pathname);
    if (!target || target.lang !== browser) return;
    // Primero se monta cerrada y en el cuadro siguiente se abre (transición corta)
    let frame = requestAnimationFrame(() => {
      setSuggestion(target);
      frame = requestAnimationFrame(() => setVisible(true));
    });
    return () => cancelAnimationFrame(frame);
  }, [language, pathname]);

  // Esc cierra el aviso, salvo que lo tome otro elemento (menú, diálogo) o haya un diálogo modal abierto
  useEffect(() => {
    if (!suggestion) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      storageSet(DISMISS_KEY, '1');
      setSuggestion(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [suggestion]);

  if (!suggestion) return null;

  // Los textos van en el idioma sugerido, no en el de la página
  const hint = LANG_HINTS[suggestion.lang];
  const dismiss = () => {
    storageSet(DISMISS_KEY, '1');
    setSuggestion(null);
  };

  return (
    <div
      className={[styles.wrap, visible ? styles.open : ''].filter(Boolean).join(' ')}
      role="region"
      aria-label={hint.region}
      lang={suggestion.lang}
    >
      <p className={styles.text}>
        {hint.text}{' '}
        <Link className={styles.link} href={suggestion.path} hrefLang={suggestion.lang}>
          {hint.link}
        </Link>
      </p>
      <button type="button" className={styles.close} aria-label={hint.dismiss} title={hint.dismissKey} onClick={dismiss}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
