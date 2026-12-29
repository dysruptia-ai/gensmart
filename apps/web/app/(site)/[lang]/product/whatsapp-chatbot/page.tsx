import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import SubpageShell from '@/components/site/product/ProductSubpage/SubpageShell';
import { subpageMetadata } from '@/components/site/product/ProductSubpage/subpageMeta';
import ChatbotFlow from '@/components/site/product/feature/ChatbotFlow';
import FeatureCards from '@/components/site/product/feature/FeatureCards';
import FeatureFaq from '@/components/site/product/feature/FeatureFaq';
import FeatureHero from '@/components/site/product/feature/FeatureHero';
import FeatureMatrix from '@/components/site/product/feature/FeatureMatrix';
import FeaturePlans from '@/components/site/product/feature/FeaturePlans';
import FeatureRelated from '@/components/site/product/feature/FeatureRelated';
import WindowsMock from '@/components/site/product/feature/WindowsMock';
import { CHATBOT_CARD_LINKS } from '@/components/site/product/feature/featureData';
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
  return subpageMetadata('productWhatsappChatbot', await resolveLang(params));
}

export const viewport: Viewport = {
  themeColor: '#0c1014',
};

/** Chatbot de WhatsApp: `/producto/chatbot-whatsapp` y `/en/product/whatsapp-chatbot`. */
export default async function ProductWhatsappChatbotPage({ params }: PageProps) {
  const lang = await resolveLang(params);
  return (
    <SubpageShell id="productWhatsappChatbot" lang={lang} variants={['isInbox']}>
      <FeatureHero id="productWhatsappChatbot">
        <WindowsMock
          id="productWhatsappChatbot"
          windows={[
            ['in', 'out', 'in', 'out'],
            ['in', 'out', 'in', 'out'],
          ]}
        />
      </FeatureHero>
      <FeatureMatrix id="productWhatsappChatbot" count={4} />
      <FeatureCards id="productWhatsappChatbot" count={4} links={CHATBOT_CARD_LINKS} note />
      <ChatbotFlow />
      <FeaturePlans id="productWhatsappChatbot" />
      <FeatureFaq id="productWhatsappChatbot" help="whatsapp" />
      <FeatureRelated id="productWhatsappChatbot" />
    </SubpageShell>
  );
}
