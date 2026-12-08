'use client';

import type { ButtonHTMLAttributes } from 'react';
import { CONSENT_ENABLED, openCookiePreferences } from '@/lib/consent-store';
import { useConsentText } from '../useConsentText';

type CookiePrefsButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'onClick' | 'children'>;

/**
 * web-67: "Preferencias de cookies" (pie del sitio). Es un botón, no un enlace: abre la configuración
 * en la misma página. Sin GTM configurado no hay nada que preferir y no se pinta.
 */
export default function CookiePrefsButton(props: CookiePrefsButtonProps) {
  const text = useConsentText();
  if (!CONSENT_ENABLED) return null;
  return (
    <button {...props} type="button" onClick={openCookiePreferences}>
      {text.settingsTitle}
    </button>
  );
}
