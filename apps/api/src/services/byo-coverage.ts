/**
 * web-59 (decisión 4): la clave propia de IA (Enterprise) solo cubre a su proveedor.
 * Un mensaje no cuenta para el plan (ni revisa el límite) solo si el plan es Enterprise y el
 * proveedor que lo responde tiene su clave guardada. OpenRouter siempre cuenta.
 * La usan el worker de mensajes (proveedor del agente) y la IA de la Bandeja (INBOX_AI.provider).
 */
export interface ByoKeysStored {
  byo_openai_key_encrypted?: string | null;
  byo_anthropic_key_encrypted?: string | null;
}

export function byoCoversProvider(
  plan: string | null | undefined,
  provider: string | null | undefined,
  org: ByoKeysStored | null | undefined
): boolean {
  if (plan !== 'enterprise' || !org) return false;
  if (provider === 'openai') return !!org.byo_openai_key_encrypted;
  if (provider === 'anthropic') return !!org.byo_anthropic_key_encrypted;
  return false;
}
