'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { OAuthProviderId } from '@/lib/oauth-links';
import styles from './OAuthButton.module.css';

export interface OAuthButtonProps {
  provider: OAuthProviderId;
  /** Inicio del flujo en la API (`oauthStartHref`). */
  href: string;
  label: string;
  /** Texto mientras navega al proveedor. */
  redirectingLabel: string;
}

/** Logo "G" oficial de Google (colores de la marca, sin modificar). */
function GoogleLogo() {
  return (
    <svg className={styles.logo} width="20" height="20" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

const LOGOS: Record<OAuthProviderId, () => React.JSX.Element> = { google: GoogleLogo };

/** web-71b: si la navegación no ocurre (sin red, "Detener"), el botón se libera solo. */
export const REDIRECT_RELEASE_MS = 10_000;

/**
 * "Continuar con …": un enlace a la API, no un botón con el script del proveedor. Sigue las pautas
 * de marca de Google (logo oficial, texto aprobado, colores claro y noche). Al hacer clic muestra
 * "Redirigiendo…" y no admite un segundo clic.
 *
 * web-71b: nunca queda bloqueado. Volver con "atrás" restaura la página del bfcache con el estado
 * anterior: `pageshow` con `persisted` lo reinicia. Cmd/Ctrl, Mayús o clic central abren otra
 * pestaña o ventana y no cambian el estado; y un límite de 10 s lo libera si no hubo navegación.
 */
export default function OAuthButton({ provider, href, label, redirectingLabel }: OAuthButtonProps) {
  const [redirecting, setRedirecting] = useState(false);
  const releaseRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const Logo = LOGOS[provider];

  useEffect(() => {
    function onPageShow(e: PageTransitionEvent) {
      if (!e.persisted) return;
      if (releaseRef.current) clearTimeout(releaseRef.current);
      releaseRef.current = null;
      setRedirecting(false);
    }
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      if (releaseRef.current) clearTimeout(releaseRef.current);
    };
  }, []);

  return (
    <a
      href={href}
      className={[styles.btn, styles[provider], redirecting && styles.redirecting].filter(Boolean).join(' ')}
      aria-busy={redirecting || undefined}
      aria-disabled={redirecting || undefined}
      onClick={(e) => {
        if (redirecting) {
          e.preventDefault();
          return;
        }
        // Otra pestaña o ventana: esta página no se va
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        setRedirecting(true);
        if (releaseRef.current) clearTimeout(releaseRef.current);
        releaseRef.current = setTimeout(() => {
          releaseRef.current = null;
          setRedirecting(false);
        }, REDIRECT_RELEASE_MS);
      }}
    >
      {redirecting ? <span className={styles.spinner} aria-hidden="true" /> : <Logo />}
      <span>{redirecting ? redirectingLabel : label}</span>
    </a>
  );
}
