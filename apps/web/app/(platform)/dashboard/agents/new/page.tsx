import { Suspense } from 'react';
import AgentWizardScreen from '@/components/app/AgentWizard/AgentWizardScreen';

export default function Page() {
  return (
    <Suspense>
      <AgentWizardScreen />
    </Suspense>
  );
}
