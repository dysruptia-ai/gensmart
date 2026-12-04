import { Suspense } from 'react';
import AdminPartners from '@/components/app/Admin/AdminPartners';

// useSearchParams (los filtros viven en la URL) necesita un límite de Suspense
export default function AdminPartnersPage() {
  return (
    <Suspense fallback={null}>
      <AdminPartners />
    </Suspense>
  );
}
