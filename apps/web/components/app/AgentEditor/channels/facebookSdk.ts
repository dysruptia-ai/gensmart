'use client';

import { useEffect } from 'react';

export interface FBSdk {
  init: (opts: Record<string, unknown>) => void;
  login: (cb: (response: { authResponse?: { code?: string; accessToken?: string } }) => void, opts: Record<string, unknown>) => void;
}

export const FACEBOOK_APP_ID = process.env['NEXT_PUBLIC_FACEBOOK_APP_ID'] ?? '';

/** Carga el SDK de Facebook una vez (WhatsApp, Messenger e Instagram comparten el script). */
export function useFacebookSdk(): void {
  useEffect(() => {
    if (!FACEBOOK_APP_ID || document.getElementById('facebook-jssdk')) return;
    const script = document.createElement('script');
    script.id = 'facebook-jssdk';
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.async = true;
    script.onload = () => {
      getFB()?.init({ appId: FACEBOOK_APP_ID, cookie: true, xfbml: false, version: 'v26.0' });
    };
    document.head.appendChild(script);
  }, []);
}

export function getFB(): FBSdk | undefined {
  return (window as Window & { FB?: FBSdk }).FB;
}
