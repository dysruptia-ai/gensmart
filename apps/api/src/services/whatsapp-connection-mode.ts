/**
 * web-93: cómo está conectado el WhatsApp de un agente, para `GET /api/whatsapp/status/:agentId`.
 * `connection_mode` lo guarda el onboarding de coexistencia (web-94); las conexiones anteriores no lo tienen
 * y son de la API (Cloud API).
 */
export type WhatsAppConnectionMode = 'cloud_api' | 'coexistence';

export function whatsappConnectionMode(cfg: Record<string, unknown> | null | undefined): WhatsAppConnectionMode | null {
  const config = cfg ?? {};
  if (!config['connected']) return null;
  const mode = config['connection_mode'];
  if (mode === 'coexistence' || mode === 'cloud_api') return mode;
  return 'cloud_api';
}
