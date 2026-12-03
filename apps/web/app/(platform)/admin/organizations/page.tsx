import { Suspense } from 'react';
import AdminOrganizations from '@/components/app/Admin/AdminOrganizations';

// useSearchParams (los filtros viven en la URL) necesita un límite de Suspense
export default function AdminOrganizationsPage() {
  return (
    <Suspense fallback={null}>
      <AdminOrganizations />
    </Suspense>
  );
}
