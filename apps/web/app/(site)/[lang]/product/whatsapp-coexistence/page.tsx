import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import SubpageShell from '@/components/site/product/ProductSubpage/SubpageShell';
import { subpageMetadata } from '@/components/site/product/ProductSubpage/subpageMeta';
import FeatureCards from '@/components/site/product/feature/FeatureCards';
import FeatureFaq from '@/components/site/product/feature/FeatureFaq';
import FeatureHero from '@/components/site/product/feature/FeatureHero';
import FeatureList from '@/components/site/product/feature/FeatureList';
import FeaturePlans from '@/components/site/product/feature/FeaturePlans';
import FeatureRelated from '@/components/site/product/feature/FeatureRelated';
import FeatureSteps from '@/components/site/product/feature/FeatureSteps';
import FeatureTable from '@/components/site/product/feature/FeatureTable';
import InboxShot from '@/components/site/product/feature/InboxShot';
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
  return subpageMetadata('productCoexistence', await resolveLang(params));
}

export const viewport: Viewport = {
  themeColor: '#0c1014',
};

/** Coexistencia: `/producto/coexistencia-whatsapp` y `/en/product/whatsapp-coexistence`. */
export default async function ProductCoexistencePage({ params }: PageProps) {
  const lang = await resolveLang(params);
  return (
    <SubpageShell id="productCoexistence" lang={lang} variants={['isInbox']}>
      <FeatureHero id="productCoexistence">
        <InboxShot />
      </FeatureHero>
      <FeatureCards id="productCoexistence" count={4} note />
      <FeatureTable id="productCoexistence" count={5} />
      <FeatureSteps id="productCoexistence" count={4} />
      <FeatureList id="productCoexistence" group="know" count={7} />
      <FeaturePlans id="productCoexistence" />
      <FeatureFaq id="productCoexistence" />
      <FeatureRelated id="productCoexistence" />
    </SubpageShell>
  );
}
