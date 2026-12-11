'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { stripGoogleSignupMarker, trackGoogleSignUpOnce } from '@/lib/analytics';
import { markUrlClean } from '@/lib/consent-store';

/**
 * web-76: `sign_up` del registro con Google. /register/google crea la cuenta y lleva al destino de
 * siempre con `?signup=google`; aquí, con la sesión ya cargada, sale el evento una sola vez por usuario
 * (lib/analytics `trackGoogleSignUpOnce`) y se limpia la URL sin recargar. El evento queda en el
 * `dataLayer`: GTM lo procesa al cargar, solo si hay consentimiento.
 */
export default function GoogleSignupTracker() {
  const { user } = useAuth();
  const pathname = usePathname();

  useEffect(() => {
    if (!user) return;
    const marker = stripGoogleSignupMarker(window.location.pathname, window.location.search, window.location.hash);
    if (!marker) return;
    trackGoogleSignUpOnce(user.id, { flow: marker.inviteFlow ? 'partner_invite' : user.partner ? 'partner' : 'normal', promo: marker.promo }, user.email);
    window.history.replaceState(window.history.state, '', marker.url);
    markUrlClean();
  }, [user, pathname]);

  return null;
}
