import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import LegalPage from '@/components/site/legal/LegalPage';
import { legalJsonLd, legalMetadata } from '@/components/site/legal/legalContent';
import SolutionShell from '@/components/site/solutions/SolutionShell';
import { getLegalDoc, type LegalDoc } from '@/lib/legal';
import { siteT } from '@/lib/site-i18n';
import { SITE_LANGUAGES, isSiteLanguage, type SiteLanguage } from '@/lib/site-routes';

interface PageProps {
  params: Promise<{ lang: string }>;
}

export function generateStaticParams() {
  return SITE_LANGUAGES.map((lang) => ({ lang }));
}

async function resolve(params: PageProps['params']): Promise<{ lang: SiteLanguage; doc: LegalDoc }> {
  const { lang } = await params;
  if (!isSiteLanguage(lang)) notFound();
  return { lang, doc: getLegalDoc('partnerTerms', lang) };
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { lang, doc } = await resolve(params);
  return legalMetadata(doc, lang);
}

export const viewport: Viewport = {
  themeColor: '#0c1014',
};

/** Términos del programa de socios (web-64): `/partners/terminos` y `/en/partners/terms`. */
export default async function PartnerTermsRoute({ params }: PageProps) {
  const { lang, doc } = await resolve(params);
  return (
    <SolutionShell jsonLd={legalJsonLd(doc, lang, siteT(lang))} cta={false}>
      <LegalPage doc={doc} lang={lang} />
    </SolutionShell>
  );
}
