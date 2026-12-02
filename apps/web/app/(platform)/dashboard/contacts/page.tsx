import { Suspense } from 'react';
import ContactsScreen from '@/components/app/Contacts/ContactsScreen';

export default function ContactsPage() {
  return (
    <Suspense>
      <ContactsScreen />
    </Suspense>
  );
}
