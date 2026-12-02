import { Suspense } from 'react';
import AgendaScreen from '@/components/app/Agenda/AgendaScreen';

export default function CalendarPage() {
  return (
    <Suspense>
      <AgendaScreen />
    </Suspense>
  );
}
