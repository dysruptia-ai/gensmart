import { Suspense } from 'react';
import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { breadcrumbJsonLd, type Crumb } from '@/components/site/Breadcrumbs/crumbs';
import NewsletterResult, { NewsletterResultLoading } from '@/components/site/newsletter/NewsletterResult';
import SolutionShell from '@/components/site/solutions/SolutionShell';
import { siteT } from '@/lib/site-i18n';
import { sitePageMetadata } from '@/lib/site-metadata';
import { SITE_LANGUAGES, isSiteLanguage, type SiteLanguage } from '@/lib/site-routes';

interface PageProps {
  params: Promise<{ lang: string }>;
}

const crumbs: readonly Crumb[] = [
  { id: 'home', labelKey: 'site.crumbs.home' },
  { id: 'blog', labelKey: 'site.crumbs.blog' },
  { id: 'newsletterConfirm', labelKey: 'site.crumbs.newsletterConfirm' },
];

export function generateStaticParams() {
  return SITE_LANGUAGES.map((lang) => ({ lang }));
}

async function resolve(params: PageProps['params']): Promise<SiteLanguage> {
  const { lang } = await params;
  if (!isSiteLanguage(lang)) notFound();
  return lang;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const lang = await resolve(params);
  const t = siteT(lang);
  return {
    ...sitePageMetadata('newsletterConfirm', lang, {
      title: t('site.meta.newsletterConfirm.title'),
      description: t('site.meta.newsletterConfirm.description'),
      ogAlt: t('site.meta.newsletterConfirm.ogAlt'),
    }),
    // Página con token: fuera del índice, del sitemap y de llms.txt; el token no sale en el Referer
    robots: { index: false, follow: true },
    referrer: 'no-referrer',
  };
}

export const viewport: Viewport = {
  themeColor: '#0c1014',
};

/** Confirmar la suscripción: `/newsletter/confirmar` y `/en/newsletter/confirm` (noindex). */
export default async function NewsletterConfirmRoute({ params }: PageProps) {
  const lang = await resolve(params);
  const t = siteT(lang);
  const jsonLd = { '@context': 'https://schema.org', '@graph': [breadcrumbJsonLd(crumbs, t, lang)] };
  return (
    <SolutionShell jsonLd={jsonLd} cta={false}>
      <Suspense fallback={<NewsletterResultLoading kind="confirm" crumbs={crumbs} />}>
        <NewsletterResult kind="confirm" lang={lang} crumbs={crumbs} />
      </Suspense>
    </SolutionShell>
  );
}
