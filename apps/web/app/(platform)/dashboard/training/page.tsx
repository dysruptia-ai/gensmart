import { Suspense } from 'react';
import TrainingScreen from '@/components/app/Training/TrainingScreen';

export default function Page() {
  return (
    <Suspense>
      <TrainingScreen />
    </Suspense>
  );
}
