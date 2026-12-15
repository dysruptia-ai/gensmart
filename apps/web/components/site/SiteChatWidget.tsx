'use client';

import { useEffect } from 'react';
import Script from 'next/script';
import { usePathname } from 'next/navigation';
import { track } from '@/lib/analytics';
import { sitePageType } from '@/lib/site-routes';

const AGENT_ID = process.env['NEXT_PUBLIC_SITE_WIDGET_AGENT_ID'];
const SRC = process.env['NEXT_PUBLIC_SITE_WIDGET_SRC'] || '/widget.js';
const API_URL = process.env['NEXT_PUBLIC_SITE_WIDGET_API_URL'];

/** web-90: evento que emite `public/widget.js` cuando la persona abre el chat. */
export const WIDGET_OPEN_EVENT = 'gensmart:widget-open';

/**
 * Widget real de GenSmart (public/widget.js) para el agente del sitio.
 * Equivale a: <script src=".../widget.js" data-agent-id="..."></script>
 * Sin NEXT_PUBLIC_SITE_WIDGET_AGENT_ID no renderiza nada.
 * widget.js lee document.currentScript: next/script crea el <script> con createElement,
 * así que currentScript apunta a esa etiqueta y sus atributos data-*.
 * web-90: se monta una sola vez en `app/(site)/[lang]/layout.tsx` (todas las páginas del sitio) y mide
 * cada apertura con `chat_widget_open` (`page` = tipo de página, sin la ruta).
 */
export default function SiteChatWidget() {
  const pathname = usePathname();

  useEffect(() => {
    if (!AGENT_ID) return;
    const onOpen = () => track('chat_widget_open', { page: sitePageType(pathname) });
    window.addEventListener(WIDGET_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(WIDGET_OPEN_EVENT, onOpen);
  }, [pathname]);

  if (!AGENT_ID) return null;
  const apiProps = API_URL ? { 'data-api-url': API_URL } : {};
  return (
    <Script
      id="gensmart-site-widget"
      src={SRC}
      strategy="lazyOnload"
      data-agent-id={AGENT_ID}
      {...apiProps}
    />
  );
}
