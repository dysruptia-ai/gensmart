import { Suspense } from 'react';
import AdminDirectoryProfileScreen from '@/components/app/Admin/AdminDirectoryProfile';

// useSearchParams (?partner= al crear la ficha desde la del socio) necesita un límite de Suspense
export default function AdminDirectoryProfilePage() {
  return (
    <Suspense fallback={null}>
      <AdminDirectoryProfileScreen />
    </Suspense>
  );
}
