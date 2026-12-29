import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import ChannelPage from '@/components/site/product/feature/ChannelPage';
import { subpageMetadata } from '@/components/site/product/ProductSubpage/subpageMeta';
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
  return subpageMetadata('productMessenger', await resolveLang(params));
}

export const viewport: Viewport = {
  themeColor: '#0c1014',
};

/** Agente de IA para Messenger: `/producto/agente-messenger` y `/en/product/messenger-agent`. */
export default async function ProductMessengerPage({ params }: PageProps) {
  return <ChannelPage id="productMessenger" lang={await resolveLang(params)} />;
}
