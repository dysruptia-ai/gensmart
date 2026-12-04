'use client';

import { lazy, type ReactNode } from 'react';
import type { SiteLanguage } from '@/lib/site-routes';

/*
 * Cada provider es un chunk aparte (`import()`): Turbopack junta en un chunk todos los
 * componentes cliente que importa el layout, así que con imports estáticos los dos
 * idiomas viajarían juntos (medido en web-66b: los dos diccionarios en /partners).
 *
 * web-66b: `React.lazy` y no `next/dynamic`. `next/dynamic` pinta en el servidor un hermano
 * de precarga (`PreloadChunks`) que en el cliente es `null`: el árbol cambia de forma y los
 * `useId` de toda la página salían distintos al hidratar (el aviso de PartnerSignupForm desde
 * web-64). Con `React.lazy` el árbol es el mismo en los dos lados; se renderiza igual en el
 * servidor y el cliente baja solo el chunk del idioma de la página.
 */
const SiteDictEs = lazy(() => import('./SiteDictEs'));
const SiteDictEn = lazy(() => import('./SiteDictEn'));

/** Pone en el contexto el diccionario del idioma de la página (uno solo). */
export default function SiteDict({ lang, children }: { lang: SiteLanguage; children: ReactNode }) {
  return lang === 'en' ? <SiteDictEn>{children}</SiteDictEn> : <SiteDictEs>{children}</SiteDictEs>;
}
