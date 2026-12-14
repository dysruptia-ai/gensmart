'use client';

import { useEffect } from 'react';
import { partnerRefCookie } from '@/lib/partner-ref';
import { readSelfCode, shouldReportClick } from './inviteClick';

const API_BASE = process.env['NEXT_PUBLIC_API_URL'] ?? '';

/** Códigos ya contados en esta carga de la página (el modo estricto de React corre el efecto dos veces). */
const counted = new Set<string>();

/**
 * web-79: la única entrada de atribución del sitio. Solo se monta con un socio APROBADO (lo decide el
 * servidor): guarda la cookie `gs_ref` (gana el último enlace; la lee el registro con correo y con Google)
 * y avisa el clic una vez por visita (la API además lo cuenta una sola vez por IP y día). No pinta nada.
 */
export default function InviteAttribution({ code }: { code: string }) {
  useEffect(() => {
    document.cookie = partnerRefCookie(code, window.location.protocol === 'https:');
    if (counted.has(code)) return;
    counted.add(code);
    // web-85: el socio que abre su propio enlace no suma clics (la API también lo descarta con su sesión)
    if (!shouldReportClick(code, readSelfCode())) return;
    void fetch(`${API_BASE}/api/partners/click`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, path: window.location.pathname }),
      keepalive: true,
    }).catch(() => undefined);
  }, [code]);
  return null;
}
