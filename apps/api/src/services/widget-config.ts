import { PARTNER_PROGRAM, limitsForAgent, widgetBrandColors, type AgentLimitsInput } from '@gensmart/shared';

/**
 * Clave de la caché (5 min) de GET /api/widget/:agentId/config. web-62: `v2` porque la respuesta
 * cambió de forma (available, accepts, colores, org_slug); web-70: `v3` por `org_name`,
 * `privacy_url` y `privacy_contact` (el aviso de IA); web-75: `v4` por `show_ai_notice`. Así no se sirve
 * una copia vieja. web-77: `v5` por `language`.
 */
export function widgetConfigCacheKey(agentId: string): string {
  return `widget:config:v5:${agentId}`;
}

/** web-75: campos de `web_config` que solo escribe el servidor (quién y cuándo apagó el aviso de IA). */
export const AI_NOTICE_SERVER_KEYS = ['ai_notice_hidden_by', 'ai_notice_hidden_at'] as const;

/**
 * web-75: prepara el `web_config` que se guarda. Quita `ai_notice_hidden_by/at` si vienen del cliente y
 * los pone el servidor: al pasar `show_ai_notice` de encendido (o sin valor) a `false`, guarda el usuario
 * y la fecha; mientras siga apagado, conserva los guardados; al volver a encender, los borra. En el
 * agente de demo de un socio (`aiNoticeLocked`) el aviso queda siempre encendido.
 */
export function prepareWebConfigAiNotice(
  previous: Record<string, unknown> | null | undefined,
  incoming: Record<string, unknown>,
  opts: { userId?: string | null; locked?: boolean; now?: Date } = {}
): Record<string, unknown> {
  const prev = previous ?? {};
  const next: Record<string, unknown> = { ...incoming };
  for (const k of AI_NOTICE_SERVER_KEYS) delete next[k];
  if (opts.locked) next['show_ai_notice'] = true;
  const wasOn = prev['show_ai_notice'] !== false;
  const isOn = next['show_ai_notice'] !== false;
  if (isOn) return next;
  if (wasOn) {
    if (opts.userId) next['ai_notice_hidden_by'] = opts.userId;
    next['ai_notice_hidden_at'] = (opts.now ?? new Date()).toISOString();
  } else {
    for (const k of AI_NOTICE_SERVER_KEYS) if (k in prev) next[k] = prev[k];
  }
  return next;
}

/** web-70: largos máximos de los dos campos opcionales del aviso de IA en `web_config`. */
export const WIDGET_PRIVACY_URL_MAX = 500;
export const WIDGET_PRIVACY_CONTACT_MAX = 120;

/**
 * web-70: el enlace a la política de privacidad del negocio, solo si es `https://` o `http://` válida
 * y de hasta 500 caracteres (nunca `javascript:` ni `data:`). Si no, `null` y no se envía.
 */
export function safePrivacyUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > WIDGET_PRIVACY_URL_MAX) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname) return null;
    return url.toString().length > WIDGET_PRIVACY_URL_MAX ? null : url.toString();
  } catch {
    return null;
  }
}

/** web-70: el contacto (correo o teléfono) como texto plano de una línea, de hasta 120 caracteres. */
export function safePrivacyContact(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  // Sin caracteres de control ni saltos de línea; espacios repetidos en uno
  const clean = Array.from(value, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : ch;
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || clean.length > WIDGET_PRIVACY_CONTACT_MAX) return null;
  return clean;
}

/** web-62: lo que el plan de la organización acepta en el widget (se ocultan el clip y el micrófono). */
export function widgetAccepts(
  plan: string | null | undefined,
  agent: AgentLimitsInput | null = null
): { images: boolean; voice: boolean } {
  // web-65: los límites del agente (el de demo de un socio acepta lo de Pro)
  const limits = limitsForAgent(plan, agent);
  return { images: limits.imageVision === true, voice: limits.voiceMessages === true };
}

/**
 * web-77: idioma del marco del widget (subtítulo, aviso, campo de texto…). Primero el del agente si tiene
 * uno propio (`web_config.language`), luego el de la organización (`settings.language`); nunca el del
 * teléfono del visitante, para que el marco hable el mismo idioma que el agente.
 */
export function widgetLanguageFor(agentLanguage: unknown, orgLanguage: unknown): 'es' | 'en' {
  for (const v of [agentLanguage, orgLanguage]) {
    if (v === 'es' || v === 'en') return v;
  }
  return 'en';
}

/** web-62: el cuerpo de config cuando el chat no está disponible (no dice por qué). */
export const WIDGET_UNAVAILABLE_BODY = {
  available: false,
  error: { message: 'This chat is not available', code: 'NOT_AVAILABLE' },
} as const;

/**
 * La configuración pública del widget. web-51: `show_powered_by` (Mostrar «Funciona con GenSmart»)
 * cuenta como encendido si el agente no lo tiene guardado. web-62: `available`, `accepts`, los colores
 * calculados con `widgetBrandColors` y `org_slug` (solo si `show_powered_by` está encendido). web-70:
 * `org_name`, `privacy_url` y `privacy_contact` para el aviso de IA (los dos últimos validados aquí).
 */
export function widgetPublicConfig(
  agent: { id: string; name: string; avatar_url: string | null; avatar_initials: string | null; partner_demo_of?: string | null },
  webCfg: Record<string, unknown>,
  welcomeMessage: string,
  org: { plan?: string | null; slug?: string | null; name?: string | null; language?: string | null } = {}
) {
  const primaryColor = (webCfg['primary_color'] as string) ?? '#25D366';
  // web-65: en el agente de demo de un socio, "Funciona con GenSmart" va siempre encendido
  const poweredByLocked = !!agent.partner_demo_of && PARTNER_PROGRAM.demoAgent.poweredByLocked;
  const showPoweredBy = poweredByLocked || webCfg['show_powered_by'] !== false;
  const colors = widgetBrandColors(primaryColor);
  // web-70: datos del aviso de IA (no dependen de `show_powered_by`). web-75: el cliente puede apagar el
  // aviso (`show_ai_notice: false`), salvo en el agente de demo de un socio
  const aiNoticeLocked = !!agent.partner_demo_of && PARTNER_PROGRAM.demoAgent.aiNoticeLocked;
  const showAiNotice = aiNoticeLocked || webCfg['show_ai_notice'] !== false;
  const orgName = typeof org.name === 'string' && org.name.trim() ? org.name.trim() : null;
  const privacyUrl = safePrivacyUrl(webCfg['privacy_url']);
  const privacyContact = safePrivacyContact(webCfg['privacy_contact']);
  return {
    available: true as const,
    agentId: agent.id,
    name: agent.name,
    avatar_url: agent.avatar_url,
    avatar_initials: agent.avatar_initials ?? agent.name.charAt(0).toUpperCase(),
    primary_color: primaryColor,
    on_primary: colors.onPrimary,
    bubble_text_color: colors.textOnWhite,
    welcome_message: welcomeMessage,
    bubble_text: (webCfg['bubble_text'] as string) ?? 'Chat with us',
    position: (webCfg['position'] as string) ?? 'bottom-right',
    show_powered_by: showPoweredBy,
    ...(showPoweredBy && org.slug ? { org_slug: org.slug } : {}),
    accepts: widgetAccepts(org.plan, agent),
    show_ai_notice: showAiNotice,
    language: widgetLanguageFor(webCfg['language'], org.language),
    ...(orgName ? { org_name: orgName } : {}),
    ...(privacyUrl ? { privacy_url: privacyUrl } : {}),
    ...(privacyContact ? { privacy_contact: privacyContact } : {}),
  };
}

/**
 * web-62: lo que recibe el agente cuando llega una imagen o un audio que el plan no admite (un widget
 * viejo en caché o una llamada directa). En inglés porque es una instrucción para el modelo; nunca
 * menciona planes ni mejoras.
 */
export const WIDGET_IMAGE_UNREADABLE =
  "[The user sent an image that can't be read in this chat. Ask them to describe it in a message.]";
export const WIDGET_IMAGE_UNREADABLE_ALSO =
  "[The user also sent an image that can't be read in this chat. If it matters, ask them to describe it.]";
export const WIDGET_VOICE_UNREADABLE =
  "[The user sent a voice message that can't be played in this chat. Ask them to type their message.]";

/** web-62: `clientMessageId` ya recibido (por sesión, 10 minutos). */
export const WIDGET_DEDUP_TTL_SECONDS = 600;
export const WIDGET_DEDUP_PENDING = 'pending';
export function widgetClientMessageKey(sessionId: string, clientMessageId: string): string {
  return `widget:cmid:${sessionId}:${clientMessageId.toLowerCase()}`;
}
