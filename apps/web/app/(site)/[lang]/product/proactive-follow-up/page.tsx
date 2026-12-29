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
import FollowUpMock from '@/components/site/product/feature/FollowUpMock';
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
  return subpageMetadata('productFollowUp', await resolveLang(params));
}

export const viewport: Viewport = {
  themeColor: '#0c1014',
};

/** Seguimiento proactivo: `/producto/seguimiento-proactivo` y `/en/product/proactive-follow-up`. */
export default async function ProductFollowUpPage({ params }: PageProps) {
  const lang = await resolveLang(params);
  return (
    <SubpageShell id="productFollowUp" lang={lang} variants={['isInbox']}>
      <FeatureHero id="productFollowUp">
        <FollowUpMock />
      </FeatureHero>
      <FeatureCards id="productFollowUp" count={4} note />
      <FeatureTable id="productFollowUp" count={5} />
      <FeatureSteps id="productFollowUp" count={4} />
      <FeatureList id="productFollowUp" group="know" count={6} />
      <FeaturePlans id="productFollowUp" />
      <FeatureFaq id="productFollowUp" />
      <FeatureRelated id="productFollowUp" />
    </SubpageShell>
  );
}
