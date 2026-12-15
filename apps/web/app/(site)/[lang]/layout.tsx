import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { sora, geist } from '@/app/fonts/site';
import '@/app/fonts/fallbacks.css';
import '../site-base.css';
import { FixedLanguageProvider } from '@/contexts/LanguageContext';
import SiteDict from '@/components/site/SiteDict';
import SiteChatWidget from '@/components/site/SiteChatWidget';
import ConsentManager from '@/components/consent/ConsentManager/ConsentManager';
import { CONSENT_DEFAULT_SCRIPT, parseGtmId } from '@/lib/consent';
import { SITE_LANGUAGES, SITE_ORIGIN, isSiteLanguage } from '@/lib/site-routes';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  verification: {
    other: { 'facebook-domain-verification': 'efxgqkwtwq248n788un7zy8nnzbdv0' },
  },
};

export const dynamicParams = false;

export function generateStaticParams() {
  return SITE_LANGUAGES.map((lang) => ({ lang }));
}

export default async function SiteLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ lang: string }>;
}) {
  const { lang } = await params;
  if (!isSiteLanguage(lang)) notFound();

  return (
    <html lang={lang} className={`${sora.variable} ${geist.variable}`}>
      {/* web-67: valores por defecto de Consent Mode v2 antes de cualquier etiqueta (solo con GTM configurado) */}
      {parseGtmId(process.env.NEXT_PUBLIC_GTM_ID) && (
        <head>
          <script dangerouslySetInnerHTML={{ __html: CONSENT_DEFAULT_SCRIPT }} />
        </head>
      )}
      <body>
        <FixedLanguageProvider language={lang}>
          <SiteDict lang={lang}>{children}</SiteDict>
          <ConsentManager />
          {/* web-90: el widget del sitio, una sola vez para todas las páginas (también la 404) */}
          <SiteChatWidget />
        </FixedLanguageProvider>
      </body>
    </html>
  );
}
