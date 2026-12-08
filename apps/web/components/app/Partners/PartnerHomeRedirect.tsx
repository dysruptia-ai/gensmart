'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { PARTNER_HOME } from '@/components/auth/authForm';

/** Una vez por pestaña: después, "Hoy" se puede abrir normalmente. */
const SEEN_KEY = 'gs_partner_home_seen';

/**
 * web-65 (0b y 0c): el socio que la API marca con `partner.home` (aprobado o en revisión, sin plan pagado
 * o registrado desde /partners) va directo a Socios al entrar a /dashboard. Solo la primera vez en la
 * pestaña, para no impedirle ver "Hoy" si lo abre a propósito.
 */
export default function PartnerHomeRedirect() {
  const { user } = useAuth();
  const router = useRouter();
  const home = !!user?.partner?.home;
  useEffect(() => {
    if (!home) return;
    try {
      if (sessionStorage.getItem(SEEN_KEY) === '1') return;
      sessionStorage.setItem(SEEN_KEY, '1');
    } catch {
      // sin sessionStorage: redirige igual
    }
    router.replace(PARTNER_HOME);
  }, [home, router]);
  return null;
}
