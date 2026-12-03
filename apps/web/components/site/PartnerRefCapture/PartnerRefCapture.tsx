'use client';

import { useEffect } from 'react';
import { normalizePartnerCode } from '@gensmart/shared';
import { partnerRefCookie, urlWithoutRef } from '@/lib/partner-ref';

const API_BASE = process.env['NEXT_PUBLIC_API_URL'] ?? '';

/**
 * web-64: enlace de socio `?ref=CODE` en cualquier página del sitio. Guarda la cookie `gs_ref`
 * (gana el último enlace), avisa el clic a la API (que solo lo cuenta si el socio está aprobado) y
 * quita `?ref=` de la barra para que no se copie ni se indexe. No pinta nada.
 */
export default function PartnerRefCapture() {
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get('ref');
    if (raw === null) return;
    const code = normalizePartnerCode(raw);
    window.history.replaceState(window.history.state, '', urlWithoutRef(window.location.href));
    if (!code) return;
    document.cookie = partnerRefCookie(code, window.location.protocol === 'https:');
    void fetch(`${API_BASE}/api/partners/click`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, path: window.location.pathname }),
      keepalive: true,
    }).catch(() => undefined);
  }, []);
  return null;
}
