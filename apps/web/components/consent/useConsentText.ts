import { useLanguage } from '@/contexts/LanguageContext';
import es from '@/i18n/consent/es.json';
import en from '@/i18n/consent/en.json';

export type ConsentText = typeof es;

/**
 * web-67: textos del aviso de cookies. Diccionario propio (`i18n/consent`) porque el aviso vive en el
 * sitio (diccionario `site`) y en la plataforma (`app`). Son ~2 KB por idioma.
 */
export function useConsentText(): ConsentText {
  const { language } = useLanguage();
  return language === 'en' ? en : es;
}
