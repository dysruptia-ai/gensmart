import type { NextConfig } from "next";

/**
 * Origen de la API para `connect-src`. En producción es api.gensmart.co (escrito abajo).
 * En desarrollo se agrega el de NEXT_PUBLIC_API_URL (por ejemplo http://localhost:4000)
 * y su WebSocket; si no, la CSP bloquea la API local y el dashboard no carga.
 */
const DEV_API_SOURCES: string = (() => {
  if (process.env.NODE_ENV === 'production') return '';
  const raw = process.env.NEXT_PUBLIC_API_URL;
  if (!raw) return '';
  try {
    const { origin, protocol, host } = new URL(raw);
    return ` ${origin} ${protocol === 'https:' ? 'wss' : 'ws'}://${host}`;
  } catch {
    return '';
  }
})();

/**
 * web-65: solo en desarrollo, las imágenes servidas por la API local (logos del directorio y avatares en
 * /uploads, que en local son http://localhost:4000). En producción la API es https y `https:` ya las cubre:
 * la CSP de producción no cambia.
 */
const DEV_IMG_SOURCES: string = process.env.NODE_ENV === 'production' ? '' : ' http://localhost:4000';

// Everything here except /widget/* — that page is embedded in customer sites via
// iframe and must stay embeddable cross-origin, so it gets no frame-ancestors/X-Frame-Options.
// web-67: Google Tag Manager con GA4 adentro (solo aquí: GTM no se carga en /widget/*). Lo que pide la guía
// de Google "Use a Content Security Policy" (developers.google.com/tag-platform/security/guides/csp) para
// GTM y GA4: el script de www.googletagmanager.com, sus píxeles y los envíos de GA4 (`collect`) a
// *.google-analytics.com y *.analytics.google.com. El script en línea de Consent Mode ya lo cubre
// 'unsafe-inline' (no hace falta nonce). Sin 'unsafe-eval'.
const GTM_SCRIPT_SRC = 'https://www.googletagmanager.com';
const GTM_IMG_SRC = 'https://www.googletagmanager.com';
const GTM_CONNECT_SRC = 'https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com';
// web-74: GA4 con funciones de Ads, Google Ads (conversiones y remarketing) y el píxel de Meta, según la
// misma guía. `*.analytics.google.com` no cubre `analytics.google.com`: va explícito (y `*.google.com`
// también lo cubre). Dominios por país del mercado: google.com.co.
const ADS_SCRIPT_SRC = 'https://*.googletagmanager.com https://www.googleadservices.com https://www.google.com https://googleads.g.doubleclick.net';
const ADS_CONNECT_SRC = [
  'https://analytics.google.com',
  'https://*.google.com',
  'https://*.googletagmanager.com',
  'https://www.googleadservices.com',
  'https://googleads.g.doubleclick.net',
  'https://*.g.doubleclick.net',
  'https://ad.doubleclick.net',
  'https://pagead2.googlesyndication.com',
  'https://www.facebook.com',
  'https://www.google.com.co',
  'https://*.google.com.co',
].join(' ');
// web-84: píxel de TikTok (cargado por GTM con consentimiento). Solo en la CSP del sitio, no en la del widget.
const TIKTOK_SCRIPT_SRC = 'https://analytics.tiktok.com';
const TIKTOK_CONNECT_SRC = 'https://analytics.tiktok.com https://analytics-ipv6.tiktokw.us https://*.tiktokw.us';
const ADS_FRAME_SRC = 'https://td.doubleclick.net https://www.googletagmanager.com';

const BASE_CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://connect.facebook.net ${GTM_SCRIPT_SRC} ${ADS_SCRIPT_SRC} ${TIKTOK_SCRIPT_SRC}`,
  // web-66: las fuentes son locales (app/fonts); ya no hace falta Google Fonts
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  `img-src 'self' data: blob: https: ${GTM_IMG_SRC}${DEV_IMG_SOURCES}`,
  `connect-src 'self' https://api.gensmart.co wss://api.gensmart.co https://challenges.cloudflare.com https://connect.facebook.net ${GTM_CONNECT_SRC} ${ADS_CONNECT_SRC} ${TIKTOK_CONNECT_SRC}${DEV_API_SOURCES}`,
  // 'self': el widget del sitio (public/widget.js) abre /widget/:agentId en un iframe del mismo origen
  // youtube-nocookie: el video de la base de conocimiento (solo se carga al hacer clic)
  `frame-src 'self' https://challenges.cloudflare.com https://www.facebook.com https://www.youtube-nocookie.com ${ADS_FRAME_SRC}`,
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ');

const WIDGET_CSP = [
  "default-src 'self'",
  // Cloudflare Turnstile (per-session human check before web Dropi orders): script, iframe and calls
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  // web-66: las fuentes son locales (app/fonts); ya no hace falta Google Fonts
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  `img-src 'self' data: blob: https:${DEV_IMG_SOURCES}`,
  "media-src 'self' data: blob: https:",
  `connect-src 'self' https://api.gensmart.co wss://api.gensmart.co https://challenges.cloudflare.com${DEV_API_SOURCES}`,
  "frame-src https://challenges.cloudflare.com",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ');

/** URLs del blog viejo (content/blog/*.md hasta web-32) y su destino. */
const OLD_BLOG_REDIRECTS: ReadonlyArray<readonly [string, string]> = [
  ['/blog/ai-lead-scoring-explained', '/en/blog/ai-lead-scoring-explained'],
  ['/blog/lead-scoring-ia-crm', '/blog/puntaje-de-leads-con-ia-explicado'],
  ['/blog/how-to-deploy-whatsapp-ai-agent', '/en/blog/how-to-deploy-whatsapp-ai-agent'],
  ['/blog/como-desplegar-agente-whatsapp-ia', '/blog/como-desplegar-un-agente-de-ia-en-whatsapp'],
  ['/blog/connect-whatsapp-one-click', '/en/blog/connect-whatsapp-one-click'],
  ['/blog/conecta-whatsapp-un-click', '/blog/conectar-whatsapp-en-dos-clics'],
  ['/blog/n8n-vs-gensmart-comparison', '/en/blog/n8n-vs-gensmart-comparison'],
  ['/blog/gensmart-vs-n8n-automatizacion', '/blog/n8n-vs-gensmart-comparativa'],
  // No hay artículo de Mastershop: la guía de la base de conocimiento cubre la conexión de tiendas
  ['/blog/como-configurar-agente-mastershop-dropshipping', '/docs/conectar-tu-tienda'],
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Hay dos layouts raíz ((platform) y (site)/[lang]): las URL sin ruta usan app/global-not-found.tsx
  experimental: {
    globalNotFound: true,
  },
  async redirects() {
    return [
      // Precios vive en /precios (es) y /en/pricing (en). La URL vieja era inglesa: va a /en/pricing.
      // Next conserva el query string (/pricing?plan=pro → /en/pricing?plan=pro).
      { source: '/pricing', destination: '/en/pricing', permanent: true },
      // Contacto vive en /contacto (es) y /en/contact (en); /contact?tipo=… conserva el query
      { source: '/contact', destination: '/en/contact', permanent: true },
      // Soluciones: los niveles intermedios no tienen página propia, van al índice de su idioma
      { source: '/soluciones/equipos', destination: '/soluciones', permanent: true },
      { source: '/soluciones/industrias', destination: '/soluciones', permanent: true },
      { source: '/en/solutions/teams', destination: '/en/solutions', permanent: true },
      { source: '/en/solutions/industries', destination: '/en/solutions', permanent: true },
      // El programa de referidos se mudó a Partners (design/web: referidos.html solo decía "se mudó")
      { source: '/referidos', destination: '/partners', permanent: true },
      { source: '/en/referrals', destination: '/en/partners', permanent: true },
      // La guía vieja de WhatsApp (en inglés) se reemplazó por la de la base de conocimiento
      // 301 (no 308): pedido explícito para la URL indexada
      { source: '/docs/whatsapp-setup', destination: '/en/docs/connect-whatsapp', statusCode: 301 },
      // Blog viejo (web-32): sus 9 URLs estaban indexadas. 301 a su equivalente nuevo; los artículos
      // en inglés vivían en /blog/<slug> y ahora van bajo /en/blog
      ...OLD_BLOG_REDIRECTS.map(([source, destination]) => ({ source, destination, statusCode: 301 as const })),
      // Acerca de y legales (web-34): las URL viejas solo tenían contenido en inglés, van a /en/…
      // (/legal/privacy-policy está registrada en Meta y quizá en Google: actualizarla tras el despliegue)
      { source: '/about', destination: '/en/about', statusCode: 301 },
      { source: '/legal/privacy-policy', destination: '/en/legal/privacy-policy', statusCode: 301 },
      { source: '/legal/terms-of-service', destination: '/en/legal/terms-of-service', statusCode: 301 },
      { source: '/legal/cookie-policy', destination: '/en/legal/cookie-policy', statusCode: 301 },
      // `/legal` y `/en/legal` no tienen página propia: a Términos de su idioma
      { source: '/legal', destination: '/legal/terminos-del-servicio', permanent: true },
      { source: '/en/legal', destination: '/en/legal/terms-of-service', permanent: true },
      // web-68: el preview del diseñador publicó la guía de marca en español en /brand/ (sus enlaces
      // y el canonical apuntan ahí). Va a /marca, no a /en/brand como /pricing: allí era la versión ES.
      // Los archivos del kit siguen en /brand/… (public/brand); solo esta ruta exacta redirige.
      { source: '/brand', destination: '/marca', statusCode: 301 },
    ];
  },
  async headers() {
    return [
      {
        source: '/widget/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: WIDGET_CSP },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
      {
        source: '/:path((?!widget).*)',
        headers: [
          { key: 'Content-Security-Policy', value: BASE_CSP },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
    ];
  },
  env: {
    NEXT_PUBLIC_FACEBOOK_APP_ID: process.env['NEXT_PUBLIC_FACEBOOK_APP_ID'] ?? '',
    NEXT_PUBLIC_FACEBOOK_CONFIG_ID: process.env['NEXT_PUBLIC_FACEBOOK_CONFIG_ID'] ?? '',
    NEXT_PUBLIC_FACEBOOK_CONFIG_ID_MESSENGER: process.env['NEXT_PUBLIC_FACEBOOK_CONFIG_ID_MESSENGER'] ?? '',
    NEXT_PUBLIC_FACEBOOK_CONFIG_ID_INSTAGRAM: process.env['NEXT_PUBLIC_FACEBOOK_CONFIG_ID_INSTAGRAM'] ?? '',
    NEXT_PUBLIC_FACEBOOK_CONFIG_ID_COEXISTENCE: process.env['NEXT_PUBLIC_FACEBOOK_CONFIG_ID_COEXISTENCE'] ?? '',
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env['NEXT_PUBLIC_TURNSTILE_SITE_KEY'] ?? '',
  },
  async rewrites() {
    // In development, proxy /api/* to the Express backend
    if (process.env.NODE_ENV === 'development') {
      return [
        {
          source: '/api/:path*',
          destination: 'http://localhost:4000/api/:path*',
        },
        {
          source: '/uploads/:path*',
          destination: 'http://localhost:4000/uploads/:path*',
        },
      ];
    }
    return [];
  },
};

export default nextConfig;
