import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import SubpageShell from '@/components/site/product/ProductSubpage/SubpageShell';
import { subpageMetadata } from '@/components/site/product/ProductSubpage/subpageMeta';
import FeatureCards from '@/components/site/product/feature/FeatureCards';
import FeatureFaq from '@/components/site/product/feature/FeatureFaq';
import FeatureHero from '@/components/site/product/feature/FeatureHero';
import FeatureList from '@/components/site/product/feature/FeatureList';
import FeatureRelated from '@/components/site/product/feature/FeatureRelated';
import { CHANNEL_CARD_LINKS } from '@/components/site/product/feature/featureData';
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
  return subpageMetadata('productChannels', await resolveLang(params));
}

export const viewport: Viewport = {
  themeColor: '#0c1014',
};

/** Centro de Canales: `/producto/canales` y `/en/product/channels`. */
export default async function ProductChannelsPage({ params }: PageProps) {
  const lang = await resolveLang(params);
  return (
    <SubpageShell id="productChannels" lang={lang} variants={['isInbox']}>
      <FeatureHero id="productChannels" titleAfter />
      <FeatureCards id="productChannels" count={6} links={CHANNEL_CARD_LINKS} />
      <FeatureList id="productChannels" group="same" count={4} />
      <FeatureFaq id="productChannels" />
      <FeatureRelated id="productChannels" />
    </SubpageShell>
  );
}
