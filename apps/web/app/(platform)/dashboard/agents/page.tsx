import { Suspense } from 'react';
import AgentsScreen from '@/components/app/Agents/AgentsScreen';

export default function Page() {
  return (
    <Suspense>
      <AgentsScreen />
    </Suspense>
  );
}
