import { Suspense } from 'react';
import AgentEditorScreen from '@/components/app/AgentEditor/AgentEditorScreen';

export default function Page() {
  return (
    <Suspense>
      <AgentEditorScreen />
    </Suspense>
  );
}
