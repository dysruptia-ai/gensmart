import type { Metadata } from 'next';
import { handjet, geistExt, soraExt, robotoMedium } from '@/app/fonts/platform';
import { sora, geist } from '@/app/fonts/site';
import '@/app/fonts/fallbacks.css';
import './platform.css';
import './gs-tokens.css';
import { AuthProvider } from '@/contexts/AuthContext';
import GoogleSignupTracker from '@/components/auth/GoogleSignupTracker';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { ToastProvider } from '@/components/ui/Toast';
import { APP_BOOT_SCRIPT } from '@/lib/app-theme';
import { CONSENT_DEFAULT_SCRIPT, parseGtmId } from '@/lib/consent';

// La plataforma no se indexa ni se comparte: sin descripción de marketing, openGraph ni twitter
export const metadata: Metadata = {
  metadataBase: new URL('https://www.gensmart.co'),
  title: {
    default: 'GenSmart',
    template: '%s | GenSmart',
  },
  robots: {
    index: false,
    follow: true,
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // `lang` y `data-gs-theme` los ajusta APP_BOOT_SCRIPT antes del primer pintado (y luego
    // LanguageProvider): por eso <html> no se compara al hidratar.
    <html
      lang="en"
      className={`${handjet.variable} ${sora.variable} ${geist.variable} ${geistExt.variable} ${soraExt.variable} ${robotoMedium.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: APP_BOOT_SCRIPT }} />
        {/* web-67: Consent Mode v2 por defecto (el script mismo se salta /widget/* y /admin/*) */}
        {parseGtmId(process.env.NEXT_PUBLIC_GTM_ID) && <script dangerouslySetInnerHTML={{ __html: CONSENT_DEFAULT_SCRIPT }} />}
      </head>
      <body>
        <AuthProvider>
          {/* web-76: `sign_up` del registro con Google (`?signup=google` en el destino) */}
          <GoogleSignupTracker />
          <LanguageProvider>
            <ToastProvider>
              {children}
            </ToastProvider>
          </LanguageProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
