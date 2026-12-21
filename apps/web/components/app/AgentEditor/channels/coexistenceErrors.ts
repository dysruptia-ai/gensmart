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

/**
 * web-97: motivo de la desconexión de coexistencia (web-95, `disconnection_info` de Meta) → clave i18n
 * completa. Meta no documenta todos los valores: lo desconocido cae en `reasonOther` con el código.
 */
export function coexistenceDisconnectionKey(d: { reason?: string | null; initiatedBy?: string | null; event?: string | null }): string {
  const base = 'agentEditor.channels.coexistence.disconnected.';
  const reason = (d.reason ?? '').toUpperCase();
  if (d.event === 'ACCOUNT_OFFBOARDED') return base + 'reasonOffboarded';
  if (reason.includes('INACTIV')) return base + 'reasonInactivity';
  if (reason.includes('NUMBER') || reason.includes('PHONE') || reason.includes('MIGRAT')) return base + 'reasonNumberChange';
  if (reason.includes('USER') || reason.includes('BUSINESS') || (d.initiatedBy ?? '').toUpperCase() === 'USER') return base + 'reasonPhoneApp';
  return base + 'reasonOther';
}
