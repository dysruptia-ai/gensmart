import { PARTNER_PROGRAM, limitsForAgent, widgetBrandColors, type AgentLimitsInput } from '@gensmart/shared';

/**
 * Clave de la caché (5 min) de GET /api/widget/:agentId/config. web-62: `v2` porque la respuesta
 * cambió de forma (available, accepts, colores, org_slug); así no se sirve una copia vieja.
 */
export function widgetConfigCacheKey(agentId: string): string {
  return `widget:config:v2:${agentId}`;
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

/** web-62: el cuerpo de config cuando el chat no está disponible (no dice por qué). */
export const WIDGET_UNAVAILABLE_BODY = {
  available: false,
  error: { message: 'This chat is not available', code: 'NOT_AVAILABLE' },
} as const;

/**
 * La configuración pública del widget. web-51: `show_powered_by` (Mostrar «Funciona con GenSmart»)
 * cuenta como encendido si el agente no lo tiene guardado. web-62: `available`, `accepts`, los colores
 * calculados con `widgetBrandColors` y `org_slug` (solo si `show_powered_by` está encendido).
 */
export function widgetPublicConfig(
  agent: { id: string; name: string; avatar_url: string | null; avatar_initials: string | null; partner_demo_of?: string | null },
  webCfg: Record<string, unknown>,
  welcomeMessage: string,
  org: { plan?: string | null; slug?: string | null } = {}
) {
  const primaryColor = (webCfg['primary_color'] as string) ?? '#25D366';
  // web-65: en el agente de demo de un socio, "Funciona con GenSmart" va siempre encendido
  const poweredByLocked = !!agent.partner_demo_of && PARTNER_PROGRAM.demoAgent.poweredByLocked;
  const showPoweredBy = poweredByLocked || webCfg['show_powered_by'] !== false;
  const colors = widgetBrandColors(primaryColor);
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
