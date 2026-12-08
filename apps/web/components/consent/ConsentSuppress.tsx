'use client';

import { useEffect } from 'react';
import { suppressConsent } from '@/lib/consent-store';

/** web-67: en las páginas de error no sale el aviso de cookies (se monta dentro de la 404 del sitio). */
export default function ConsentSuppress() {
  useEffect(() => suppressConsent(), []);
  return null;
}
