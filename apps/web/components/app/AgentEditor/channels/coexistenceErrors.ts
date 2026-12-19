// web-93: errores de POST /api/whatsapp/coexistence-signup-complete (web-94) → clave i18n completa.
// Sin JSX ni promesas: lo usa el flujo que arranca en el callback de FB.login.

const PREFIX = 'agentEditor.channels.coexistence.errors.';

export function coexistenceErrorKey(code: string | null | undefined): string {
  switch (code) {
    case 'NOT_ON_BUSINESS_APP':
      return PREFIX + 'notOnBusinessApp';
    case 'AGENT_ALREADY_CONNECTED':
      return PREFIX + 'agentAlreadyConnected';
    case 'PHONE_ALREADY_CONNECTED':
      return PREFIX + 'phoneAlreadyConnected';
    case 'NO_WABA_SHARED':
    case 'NO_PHONE_FOUND':
      return PREFIX + 'noWabaOrPhone';
    case 'CODE_EXCHANGE_FAILED':
    case 'INVALID_FB_TOKEN':
      return PREFIX + 'metaNotConfirmed';
    case 'WEBHOOK_SUBSCRIBE_FAILED':
      return PREFIX + 'webhookSubscribeFailed';
    case 'PLAN_LIMIT':
      return 'agentEditor.channels.whatsapp.errors.planLimit';
    default:
      return PREFIX + 'generic';
  }
}
