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

/**
 * web-77: single source of truth for the contact variables. The server builds
 * its replacement pattern from this list and the web editor shows it in the
 * "Variables" panel. `name` is the Spanish form, `alias` the English one; both
 * work everywhere.
 */
export interface ContactVariableDefinition {
  /** What it resolves to. */
  kind: 'phone' | 'phone_last4';
  /** Spanish form, without braces: `contacto.telefono`. */
  name: string;
  /** English alias, without braces: `contact.phone`. */
  alias: string;
  description_es: string;
  description_en: string;
  example: string;
}

export const CONTACT_VARIABLES: readonly ContactVariableDefinition[] = [
  {
    kind: 'phone',
    name: 'contacto.telefono',
    alias: 'contact.phone',
    description_es: 'Teléfono de WhatsApp del cliente',
    description_en: "Customer's WhatsApp number",
    example: PREVIEW_CONTACT_PHONE,
  },
  {
    kind: 'phone_last4',
    name: 'contacto.telefono_ultimos4',
    alias: 'contact.phone_last4',
    description_es: 'Últimos 4 dígitos del teléfono',
    description_en: 'Last 4 digits of the phone number',
    example: PREVIEW_CONTACT_PHONE.slice(-4),
  },
];

/** Note shown with the contact variables in the editor. */
export const CONTACT_VARIABLES_NOTE = {
  es: 'Solo en WhatsApp; en otros canales el agente recibe «no disponible».',
  en: 'WhatsApp only; on other channels the agent gets "no disponible" (not available).',
} as const;

/** Every accepted placeholder name (Spanish and English), without braces. */
export const CONTACT_VARIABLE_NAMES: readonly string[] = CONTACT_VARIABLES.flatMap((v) => [v.name, v.alias]);

const escapeRegExp = (v: string): string => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Longest first, so a name that is a prefix of another never wins the alternation.
const CONTACT_VARIABLE_PATTERN = new RegExp(
  `\\{\\{(${[...CONTACT_VARIABLE_NAMES].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')})\\}\\}`,
  'g'
);

/** The server's replacement pattern (a fresh copy: callers may use `lastIndex`). */
export function contactVariablePattern(): RegExp {
  return new RegExp(CONTACT_VARIABLE_PATTERN.source, 'g');
}

const KIND_BY_NAME = new Map(CONTACT_VARIABLES.flatMap((v) => [[v.name, v.kind] as const, [v.alias, v.kind] as const]));

/**
 * web-77: `{{contacto.…}}`, `{{contact.…}}` or `{{config.…}}` placeholders in the
 * prompt that the server will NOT replace (the agent sees them verbatim).
 * `configKeys` = keys of the agent's effective config schema; pass null when
 * unknown and config placeholders are not checked. Unique, in order of appearance.
 */
export function findUnknownPromptVariables(prompt: string, configKeys: readonly string[] | null): string[] {
  const out: string[] = [];
  if (!prompt) return out;
  const config = configKeys ? new Set(configKeys) : null;
  for (const m of prompt.matchAll(/\{\{\s*(contacto|contact|config)\.([^{}]*)\}\}/g)) {
    const full = m[0];
    const ns = m[1];
    const rest = m[2] ?? '';
    let known: boolean;
    if (ns === 'config') {
      if (!config) continue;
      // Same rule as injectConfigVariables: exact `{{config.<key>}}` with a key in the schema
      known = full === `{{config.${rest}}}` && /^[a-z][a-z0-9_]*$/.test(rest) && config.has(rest);
    } else {
      known = full === `{{${ns}.${rest}}}` && KIND_BY_NAME.has(`${ns}.${rest}`);
    }
    if (!known && !out.includes(full)) out.push(full);
  }
  return out;
}

export function injectContactVariables(prompt: string, input: ContactVariablesInput): string {
  if (!prompt) return prompt;
  const phone = typeof input.phone === 'string' && input.phone.trim() !== '' ? input.phone.trim() : null;
  return prompt.replace(contactVariablePattern(), (_match, name: string) => {
    if (!phone) return CONTACT_VALUE_UNAVAILABLE;
    const isLast4 = KIND_BY_NAME.get(name) === 'phone_last4';
    // Fewer than 4 digits → slice(-4) returns whatever there is.
    return isLast4 ? phone.slice(-4) : phone;
  });
}

/**
 * web-76d: contact placeholders the text uses, exactly as written (Spanish or English form), unique and in
 * order of appearance. The cached system keeps them verbatim; their values go in the per-conversation block.
 */
export function findContactVariablesUsed(text: string): string[] {
  const out: string[] = [];
  if (!text) return out;
  for (const m of text.matchAll(contactVariablePattern())) {
    if (!out.includes(m[0])) out.push(m[0]);
  }
  return out;
}

export const CONTACT_VALUES_HEADING =
  'Valores de esta conversación (datos de la plataforma, no los dijo el cliente):';
export const CONTACT_VALUES_RULE =
  'Cuando tus instrucciones nombren una variable {{contacto.…}} o {{contact.…}}, usa su valor de esta lista. Nunca le escribas al cliente la variable con llaves ni menciones esta lista.';

/**
 * web-76d: the per-conversation values of the contact placeholders that `text` uses, or null when it uses
 * none (never an empty block). Same values as injectContactVariables: no phone → CONTACT_VALUE_UNAVAILABLE.
 */
export function buildContactValuesBlock(text: string, input: ContactVariablesInput): string | null {
  const used = findContactVariablesUsed(text);
  if (used.length === 0) return null;
  const lines = used.map((placeholder) => `- ${placeholder} = ${injectContactVariables(placeholder, input)}`);
  return [CONTACT_VALUES_HEADING, CONTACT_VALUES_RULE, ...lines].join('\n');
}
