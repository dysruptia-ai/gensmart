import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { normalizePartnerCode } from '@gensmart/shared';
import InvitationPage from '@/components/site/invitation/InvitationPage';
import { decodeInviteSegment, fetchPartnerInvite } from '@/lib/partner-invite';
import { OG_LOCALE } from '@/lib/site-metadata';
import { siteT } from '@/lib/site-i18n';
import { isSiteLanguage, type SiteLanguage } from '@/lib/site-routes';

interface PageProps {
  params: Promise<{ lang: string; code: string }>;
}

/** Cualquier código llega aquí (no hay lista): se renderiza por petición y quién invita se cachea por código. */
export const dynamicParams = true;
export const dynamic = 'force-dynamic';

async function resolve(params: PageProps['params']): Promise<{ lang: SiteLanguage; code: string | null }> {
  const { lang, code } = await params;
  if (!isSiteLanguage(lang)) notFound();
  return { lang, code: normalizePartnerCode(decodeInviteSegment(code)) };
}

/**
 * web-79: `noindex, follow`, sin canonical ni hreflang (cada enlace es de un socio: no hay versión que
 * indexar), y sin OG url propia. robots.txt no la bloquea, para que Google lea el `noindex`.
 */
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { lang, code } = await resolve(params);
  const { trialDays } = await fetchPartnerInvite(code);
  const t = siteT(lang);
  const title = t('site.meta.invite.title', { days: trialDays });
  const description = t('site.meta.invite.description', { days: trialDays });
  return {
    title: { absolute: title },
    description,
    robots: { index: false, follow: true },
    openGraph: {
      type: 'website',
      siteName: 'GenSmart',
      title,
      description,
      locale: OG_LOCALE[lang],
      images: [{ url: `/site/img/hero-motion-poster-${lang}.webp`, alt: t('site.meta.invite.ogAlt') }],
    },
    twitter: { card: 'summary_large_image', title, description, images: [`/site/img/hero-motion-poster-${lang}.webp`] },
  };
}

export const viewport: Viewport = { themeColor: '#0c1014' };

export default async function InvitationRoute({ params }: PageProps) {
  const { lang, code } = await resolve(params);
  const { partner, trialDays } = await fetchPartnerInvite(code);
  // Solo con un socio aprobado viaja el código al cliente (cookie, clic y registro)
  return <InvitationPage lang={lang} trialDays={trialDays} inviter={partner && code ? { code, name: partner.name } : null} />;
}
