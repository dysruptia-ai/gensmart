'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from 'react';
import {
  api,
  setAccessToken,
  ApiError,
  refreshSession,
  isTransientRefreshError,
  refreshRetryDelay,
} from '@/lib/api';
import type { WelcomeSurveyStatus } from '@gensmart/shared';
import { disconnectSharedSocket, useWebSocket, type WebSocketEvents } from '@/hooks/useWebSocket';
import { signupTimeZone } from '@/lib/org-time';
import { withGaClientId } from '@/lib/ga-client-id';
import { useGaClientIdSync } from '@/lib/ga-consent-sync';

/** web-71b: `{ timezone }` si el navegador la da; si no, nada (la API deja la zona de siempre). */
function withSignupTimeZone(): { timezone?: string } {
  const timezone = signupTimeZone();
  return timezone ? { timezone } : {};
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: string;
  orgId: string;
  orgName: string;
  orgIsSuspended: boolean;
  /** web-92: suspendida a mano desde Admin (ella o su madre): aviso de soporte en vez de "reactiva". */
  orgSuspendedByAdmin?: boolean;
  orgTrialEndsAt: string | null;
  totpEnabled: boolean;
  language: string;
  isSuperAdmin: boolean;
  /** Cuestionario de bienvenida (web-37): `pending` = el ingreso manda a /welcome. No es el tour guiado. */
  welcomeSurvey: WelcomeSurveyStatus;
  /** web-65: socio (destino al entrar y aviso tranquilo). null si no pidió unirse. */
  partner?: AuthPartner | null;
}

export interface AuthPartner {
  status: 'applied' | 'approved' | 'rejected' | 'suspended';
  /** Entra directo a Socios. */
  home: boolean;
  /** En vez de los avisos de suspensión, el aviso tranquilo de socio. */
  calmNotice: boolean;
}

export interface OAuthSignupOptions {
  token: string;
  name: string;
  organizationName: string;
  acceptTerms: boolean;
  promoCode?: string;
  language?: 'es' | 'en';
}

interface LoginResult {
  requires2FA?: boolean;
  tempToken?: string;
  user?: AuthUser;
}

interface RegisterResult {
  email: string;
  promoApplied: boolean;
}

interface RegisterOptions {
  email: string;
  password: string;
  name: string;
  organizationName: string;
  turnstileToken: string;
  promoCode?: string;
  plan?: string;
  /** Casilla de Términos y Privacidad: la API exige `true`. */
  acceptTerms: boolean;
  /** Idioma activo de la pantalla: queda en users.language. */
  language?: 'es' | 'en';
  /** `?ref=` del enlace (atribución de socios), ya filtrado por `signupRefSchema`. */
  ref?: string;
  /** web-66b: `?promo=` de la barra de Navidad (código de Stripe); la API lo valida y lo guarda en la organización. */
  checkoutPromo?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  /** Convenience alias for user?.orgIsSuspended ?? false — gates mutation buttons across the dashboard. */
  isSuspended: boolean;
  /** web-92: la suspensión es manual (Admin). Solo cambia el texto; el bloqueo es el mismo. */
  isSuspendedByAdmin: boolean;
  login: (email: string, password: string) => Promise<LoginResult>;
  verify2FA: (tempToken: string, code: string) => Promise<AuthUser>;
  /** Completa el registro con un proveedor (web-38): crea la cuenta y deja la sesión abierta. */
  completeOAuthSignup: (options: OAuthSignupOptions) => Promise<{ user: AuthUser; from: string; promoApplied: boolean }>;
  register: (options: RegisterOptions) => Promise<RegisterResult>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthResponse {
  accessToken: string;
  user: AuthUser;
  requires2FA?: boolean;
  tempToken?: string;
}

/** Single-flight refresh from lib/api.ts (it sets or keeps the access token itself); typed with this file's AuthUser. */
async function renewSession(): Promise<AuthResponse> {
  return (await refreshSession()) as AuthResponse;
}

// How many ms before expiry to refresh (1 min = 60_000ms; access token is 15min)
const REFRESH_BEFORE_EXPIRY_MS = 60_000;
const ACCESS_TOKEN_LIFETIME_MS = 14 * 60_000; // refresh at 14 min

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { on, off } = useWebSocket();

  // Flips orgIsSuspended immediately on the real-time event, instead of waiting for the next
  // silent refresh — the cron/Stripe webhook notify every open tab of the affected org.
  useEffect(() => {
    // web-92: `reason: 'admin'` = suspensión manual; otra razón del servidor = falta de pago. El 403
    // (`api_403`) solo dice que está suspendida: conserva el tipo salvo que traiga `byAdmin`.
    const handleSuspended: WebSocketEvents['org:suspended'] = (data) => {
      const reason = data?.reason;
      setUser((prev) =>
        prev
          ? {
              ...prev,
              orgIsSuspended: true,
              orgSuspendedByAdmin: reason === 'admin' ? true : reason === 'api_403' ? prev.orgSuspendedByAdmin : false,
            }
          : prev
      );
    };
    const handleReactivated: WebSocketEvents['org:reactivated'] = () => {
      setUser((prev) => (prev ? { ...prev, orgIsSuspended: false, orgSuspendedByAdmin: false } : prev));
    };
    on('org:suspended', handleSuspended);
    on('org:reactivated', handleReactivated);
    // Also triggered by lib/api.ts on a 403 ORG_SUSPENDED response, in case the WS event is
    // delayed or the socket is disconnected.
    const handleDomEvent = (e: Event) =>
      handleSuspended({ reason: (e as CustomEvent<{ byAdmin?: boolean } | null>).detail?.byAdmin ? 'admin' : 'api_403' });
    window.addEventListener('org:suspended', handleDomEvent);
    return () => {
      off('org:suspended', handleSuspended);
      off('org:reactivated', handleReactivated);
      window.removeEventListener('org:suspended', handleDomEvent);
    };
  }, [on, off]);

  const closeSession = useCallback(() => {
    setUser(null);
    setAccessToken(null);
    disconnectSharedSocket();
  }, []);

  // Renews the session; on 429/5xx/network (web-61b) it keeps user and token and tries again with
  // growing waits (5 s, 15 s, 60 s...). Only the 401s that close a session today close it here.
  const scheduleRefresh = useCallback(
    (delayMs: number = ACCESS_TOKEN_LIFETIME_MS - REFRESH_BEFORE_EXPIRY_MS, attempt = 0) => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(async () => {
        try {
          const data = await renewSession();
          setUser(data.user);
          scheduleRefresh();
        } catch (err) {
          if (isTransientRefreshError(err)) scheduleRefresh(refreshRetryDelay(attempt), attempt + 1);
          else closeSession();
        }
      }, delayMs);
    },
    [closeSession]
  );

  // Silent refresh on mount to restore session. A transient failure keeps the loading state and
  // retries instead of sending the user to /login.
  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const attemptRestore = async (attempt: number): Promise<void> => {
      try {
        const data = await renewSession();
        if (cancelled) return;
        setUser(data.user);
        scheduleRefresh();
        setIsLoading(false);
      } catch (err) {
        if (cancelled) return;
        if (isTransientRefreshError(err)) {
          retryTimer = setTimeout(() => void attemptRestore(attempt + 1), refreshRetryDelay(attempt));
          return;
        }
        closeSession();
        setIsLoading(false);
      }
    };
    void attemptRestore(0);
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [scheduleRefresh, closeSession]);

  const login = useCallback(
    async (email: string, password: string): Promise<LoginResult> => {
      const data = await api.post<AuthResponse>('/api/auth/login', { email, password });
      if (data.requires2FA) {
        return { requires2FA: true, tempToken: data.tempToken };
      }
      setAccessToken(data.accessToken);
      setUser(data.user);
      scheduleRefresh();
      return { user: data.user };
    },
    [scheduleRefresh]
  );

  const verify2FA = useCallback(
    async (tempToken: string, code: string): Promise<AuthUser> => {
      const data = await api.post<AuthResponse>('/api/auth/2fa/verify', { tempToken, code });
      setAccessToken(data.accessToken);
      setUser(data.user);
      scheduleRefresh();
      return data.user;
    },
    [scheduleRefresh]
  );

  const completeOAuthSignup = useCallback(
    async (options: OAuthSignupOptions): Promise<{ user: AuthUser; from: string; promoApplied: boolean }> => {
      const data = await api.post<AuthResponse & { from: string; promoApplied?: boolean }>('/api/auth/oauth/complete', {
        token: options.token,
        name: options.name,
        organizationName: options.organizationName,
        acceptTerms: options.acceptTerms,
        ...(options.promoCode ? { promoCode: options.promoCode } : {}),
        ...(options.language ? { language: options.language } : {}),
        // web-71b: la zona del navegador para organizations.settings.timezone
        ...withSignupTimeZone(),
        // web-73: client_id de GA4, solo con consentimiento de analítica
        ...withGaClientId(),
      });
      setAccessToken(data.accessToken);
      setUser(data.user);
      scheduleRefresh();
      return { user: data.user, from: data.from, promoApplied: data.promoApplied === true };
    },
    [scheduleRefresh]
  );

  const register = useCallback(
    async (options: RegisterOptions): Promise<RegisterResult> => {
      const { email, password, name, organizationName, turnstileToken, promoCode, plan, acceptTerms, ref, language, checkoutPromo } = options;
      // No session is created: the account becomes usable once the emailed link is confirmed
      const data = await api.post<{ message: string; email: string; promoApplied: boolean }>('/api/auth/register', {
        email,
        password,
        name,
        organizationName,
        turnstileToken,
        acceptTerms,
        ...(language ? { language } : {}),
        ...(promoCode ? { promoCode } : {}),
        ...(plan ? { plan } : {}),
        ...(ref ? { ref } : {}),
        ...(checkoutPromo ? { checkoutPromo } : {}),
        ...withSignupTimeZone(),
        ...withGaClientId(),
      });
      return { email: data.email, promoApplied: data.promoApplied };
    },
    []
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await api.post('/api/auth/logout');
    } catch (err) {
      // ignore logout errors — clear state regardless
      if (!(err instanceof ApiError)) console.error(err);
    } finally {
      setAccessToken(null);
      disconnectSharedSocket();
      setUser(null);
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    }
  }, []);

  const refreshUser = useCallback(async (): Promise<void> => {
    const data = await renewSession();
    setUser(data.user);
  }, []);


  // web-73b: retirar o no aceptar la analítica borra el client_id de GA4 de la organización
  // web-81b: la API solo deja a Dueño o Administrador (el client_id se guarda al registrarse o al pagar)
  useGaClientIdSync(user && (user.role === 'owner' || user.role === 'admin') ? user.orgId : null);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        isSuspended: user?.orgIsSuspended ?? false,
        isSuspendedByAdmin: (user?.orgIsSuspended ?? false) && user?.orgSuspendedByAdmin === true,
        login,
        verify2FA,
        completeOAuthSignup,
        register,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
