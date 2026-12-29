import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import SolutionShell from '@/components/site/solutions/SolutionShell';
import LinkToolPage from '@/components/site/tools/LinkToolPage';
import { linkToolJsonLd } from '@/components/site/tools/toolsData';
import { siteT } from '@/lib/site-i18n';
import { sitePageMetadata } from '@/lib/site-metadata';
import { isSiteLanguage, type SiteLanguage } from '@/lib/site-routes';

interface PageProps {
  params: Promise<{ lang: string }>;
}

async function resolveLang(params: PageProps['params']): Promise<SiteLanguage> {
  const { lang } = await params;
  if (!isSiteLanguage(lang)) notFound();
  return lang;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const lang = await resolveLang(params);
  const t = siteT(lang);
  return sitePageMetadata('toolWhatsappLink', lang, {
    title: t('site.meta.toolWhatsappLink.title'),
    description: t('site.meta.toolWhatsappLink.description'),
    ogAlt: t('site.meta.toolWhatsappLink.ogAlt'),
  });
}

export const viewport: Viewport = {
  themeColor: '#0c1014',
};

/** Link de WhatsApp: `/herramientas/link-de-whatsapp` y `/en/tools/whatsapp-link-generator`. */
export default async function WhatsappLinkRoute({ params }: PageProps) {
  const lang = await resolveLang(params);
  return (
    // La página ya trae su propio cierre ("Qué sigue después de crear tu link")
    <SolutionShell jsonLd={linkToolJsonLd(siteT(lang), lang)} cta={false}>
      <LinkToolPage />
    </SolutionShell>
  );
}
