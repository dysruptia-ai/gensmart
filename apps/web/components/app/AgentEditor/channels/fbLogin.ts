// This module must NEVER import or define non-synchronous functions (no await, no promises).
// The Facebook SDK scans the entire closure of the FB.login callback
// for that keyword and throws if found anywhere in scope (this file must not even mention it).

// Receives the authorization code, or the access token when responseType is 'token'
type FBLoginCallback = (code: string | null) => void;

interface FBLoginOptions {
  responseType?: 'code' | 'token';
  /** web-93: coexistencia (número de la app WhatsApp Business). */
  featureType?: 'whatsapp_business_app_onboarding';
}

interface FBInstance {
  login: (
    cb: (response: { authResponse?: { code?: string; accessToken?: string } }) => void,
    opts: Record<string, unknown>
  ) => void;
}

export function fbLoginEmbeddedSignup(
  FB: FBInstance,
  configId: string,
  onResult: FBLoginCallback,
  opts?: FBLoginOptions
): void {
  const responseType = opts && opts.responseType === 'token' ? 'token' : 'code';
  const extras: Record<string, unknown> = { setup: {} };
  if (opts && opts.featureType === 'whatsapp_business_app_onboarding') {
    extras['featureType'] = 'whatsapp_business_app_onboarding';
    extras['sessionInfoVersion'] = '3';
  }
  FB.login(
    function(response) {
      const auth = response && response.authResponse;
      const value = auth && (responseType === 'token' ? auth.accessToken : auth.code);
      onResult(value || null);
    },
    {
      config_id: configId,
      response_type: responseType,
      override_default_response_type: true,
      extras: extras,
    }
  );
}
