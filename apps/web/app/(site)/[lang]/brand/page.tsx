import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import BrandPage from '@/components/site/brand/BrandPage';
import { brandJsonLd } from '@/components/site/brand/brandData';
import SolutionShell from '@/components/site/solutions/SolutionShell';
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
  return sitePageMetadata('brand', lang, {
    title: t('site.meta.brand.title'),
    description: t('site.meta.brand.description'),
    ogAlt: t('site.meta.brand.ogAlt'),
  });
}

export const viewport: Viewport = {
  // El hero de la guía es tinta (#0A0D0B); el preview usa #05070a, el sitio #0c1014
  themeColor: '#0c1014',
};

/** web-68: Guías de marca y logotipo: `/marca` y `/en/brand`. Sin CTA final: la página cierra con la descarga del kit. */
export default async function BrandRoute({ params }: PageProps) {
  const lang = await resolveLang(params);
  return (
    <SolutionShell jsonLd={brandJsonLd(siteT(lang), lang)} cta={false}>
      <BrandPage />
    </SolutionShell>
  );
}
