/**
 * web-76a: contact system variables for the agent's system prompt.
 *
 *   {{contacto.telefono}}          / {{contact.phone}}        → full number from Meta (digits, country code)
 *   {{contacto.telefono_ultimos4}} / {{contact.phone_last4}}  → last 4 digits, computed here (never by the LLM)
 *
 * Only those four exact placeholders are replaced. Anything else (including
 * {{config.*}}) is left verbatim, so a prompt that doesn't use them is
 * returned byte-for-byte unchanged.
 */

export const CONTACT_VALUE_UNAVAILABLE = 'no disponible';

/** Example number used by the agent preview / "Probar agente". */
export const PREVIEW_CONTACT_PHONE = '573001234567';

export interface ContactVariablesInput {
  /** Full phone number, or null/undefined when unknown. */
  phone?: string | null;
}

/**
 * Source of truth for the phone: WhatsApp's `channel_metadata.wa_from` (set
 * from the signed Meta webhook, never overwritten). Any other channel, or a
 * missing value → null. contacts.phone is deliberately NOT used.
 */
export function contactPhoneFromConversation(
  channel: string,
  channelMetadata: Record<string, unknown> | null | undefined
): string | null {
  if (channel !== 'whatsapp') return null;
  const waFrom = channelMetadata?.['wa_from'];
  if (typeof waFrom !== 'string') return null;
  const trimmed = waFrom.trim();
  return trimmed === '' ? null : trimmed;
}

const CONTACT_VARIABLE_PATTERN =
  /\{\{(contacto\.telefono_ultimos4|contacto\.telefono|contact\.phone_last4|contact\.phone)\}\}/g;

export function injectContactVariables(prompt: string, input: ContactVariablesInput): string {
  if (!prompt) return prompt;
  const phone = typeof input.phone === 'string' && input.phone.trim() !== '' ? input.phone.trim() : null;
  return prompt.replace(CONTACT_VARIABLE_PATTERN, (_match, name: string) => {
    if (!phone) return CONTACT_VALUE_UNAVAILABLE;
    const isLast4 = name === 'contacto.telefono_ultimos4' || name === 'contact.phone_last4';
    // Fewer than 4 digits → slice(-4) returns whatever there is.
    return isLast4 ? phone.slice(-4) : phone;
  });
}
