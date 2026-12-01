import { Suspense } from 'react';
import KnowledgeScreen from '@/components/app/Knowledge/KnowledgeScreen';

export default function Page() {
  return (
    <Suspense>
      <KnowledgeScreen />
    </Suspense>
  );
}
