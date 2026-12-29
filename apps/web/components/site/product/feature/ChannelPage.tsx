import type { SiteLanguage } from '@/lib/site-routes';
import SubpageShell from '../ProductSubpage/SubpageShell';
import FeatureCards from './FeatureCards';
import FeatureFaq from './FeatureFaq';
import FeatureHero from './FeatureHero';
import FeatureList from './FeatureList';
import FeaturePlans from './FeaturePlans';
import FeatureRelated from './FeatureRelated';
import FeatureSteps from './FeatureSteps';
import FeatureTable from './FeatureTable';
import WindowsMock from './WindowsMock';
import type { ChannelPageId } from './featureData';

interface ChannelPageProps {
  id: ChannelPageId;
  lang: SiteLanguage;
}

/** Canales cuyo `h1` sigue después del tramo resaltado. */
const TITLE_AFTER: readonly ChannelPageId[] = ['productMessenger', 'productEmail'];

/** Página de un canal: la conversación y el resumen del agente, qué hace, qué conviene saber y preguntas. */
export default function ChannelPage({ id, lang }: ChannelPageProps) {
  return (
    <SubpageShell id={id} lang={lang} variants={['isInbox']}>
      <FeatureHero id={id} titleAfter={TITLE_AFTER.includes(id)}>
        <WindowsMock id={id} windows={[['in', 'out', 'in', 'out'], ['out']]} />
      </FeatureHero>
      <FeatureCards id={id} count={4} note />
      <FeatureTable id={id} count={4} />
      <FeatureSteps id={id} count={4} />
      <FeatureList id={id} group="know" count={3} />
      <FeaturePlans id={id} />
      <FeatureFaq id={id} />
      <FeatureRelated id={id} />
    </SubpageShell>
  );
}
