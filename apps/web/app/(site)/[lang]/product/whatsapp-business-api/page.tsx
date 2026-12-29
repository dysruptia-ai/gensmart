import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import SubpageShell from '@/components/site/product/ProductSubpage/SubpageShell';
import { subpageMetadata } from '@/components/site/product/ProductSubpage/subpageMeta';
import ApiCompare from '@/components/site/product/feature/ApiCompare';
import ApiFlow from '@/components/site/product/feature/ApiFlow';
import ApiNeed from '@/components/site/product/feature/ApiNeed';
import ApiWindow from '@/components/site/product/feature/ApiWindow';
import FeatureCards from '@/components/site/product/feature/FeatureCards';
import FeatureFaq from '@/components/site/product/feature/FeatureFaq';
import FeatureHero from '@/components/site/product/feature/FeatureHero';
import FeatureMatrix from '@/components/site/product/feature/FeatureMatrix';
import FeatureRelated from '@/components/site/product/feature/FeatureRelated';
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
  return subpageMetadata('productWhatsappApi', await resolveLang(params));
}

export const viewport: Viewport = {
  themeColor: '#0c1014',
};

/** API de WhatsApp Business: `/producto/whatsapp-business-api` y `/en/product/whatsapp-business-api`. */
export default async function ProductWhatsappApiPage({ params }: PageProps) {
  const lang = await resolveLang(params);
  return (
    <SubpageShell id="productWhatsappApi" lang={lang} variants={['isInbox']}>
      <FeatureHero id="productWhatsappApi" />
      <ApiCompare />
      <FeatureCards id="productWhatsappApi" count={3} columns={3} surface="dark" lead />
      <ApiWindow />
      <FeatureMatrix id="productWhatsappApi" count={4} firstHeader notes />
      <ApiNeed />
      <ApiFlow />
      <FeatureFaq id="productWhatsappApi" help="whatsapp" />
      <FeatureRelated id="productWhatsappApi" />
    </SubpageShell>
  );
}
