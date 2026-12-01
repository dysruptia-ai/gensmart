/** Clave de la caché (5 min) de GET /api/widget/:agentId/config. */
export function widgetConfigCacheKey(agentId: string): string {
  return `widget:config:${agentId}`;
}

/**
 * La configuración pública del widget. web-51: `show_powered_by` (Mostrar «Funciona con GenSmart»)
 * cuenta como encendido si el agente no lo tiene guardado.
 */
export function widgetPublicConfig(
  agent: { id: string; name: string; avatar_url: string | null; avatar_initials: string | null },
  webCfg: Record<string, unknown>,
  welcomeMessage: string
) {
  return {
    agentId: agent.id,
    name: agent.name,
    avatar_url: agent.avatar_url,
    avatar_initials: agent.avatar_initials ?? agent.name.charAt(0).toUpperCase(),
    primary_color: (webCfg['primary_color'] as string) ?? '#25D366',
    welcome_message: welcomeMessage,
    bubble_text: (webCfg['bubble_text'] as string) ?? 'Chat with us',
    position: (webCfg['position'] as string) ?? 'bottom-right',
    show_powered_by: webCfg['show_powered_by'] !== false,
  };
}
