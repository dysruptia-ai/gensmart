import { Suspense } from 'react';
import FunnelScreen from '@/components/app/Funnel/FunnelScreen';

export default function FunnelPage() {
  return (
    <Suspense>
      <FunnelScreen />
    </Suspense>
  );
}
