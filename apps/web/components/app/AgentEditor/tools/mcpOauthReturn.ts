import { api, ApiError } from '@/lib/api';

/**
 * Regreso del OAuth de un proveedor MCP (`?mcp_oauth=pending|error&provider&ticket|reason`). La API siempre
 * vuelve al editor del agente; web-53: si el OAuth empezó en el asistente «Crear agente», el editor lo
 * reenvía al paso «Conectar tu tienda» con los mismos parámetros y el asistente lo completa con esto mismo.
 */

const WIZARD_KEY = 'gs.agentWizard.oauthAgent';

/** El asistente marca (o desmarca) el agente cuyo OAuth debe volver a él. Solo en esta pestaña. */
export function markWizardOauth(agentId: string | null): void {
  try {
    if (agentId) window.sessionStorage.setItem(WIZARD_KEY, agentId);
    else window.sessionStorage.removeItem(WIZARD_KEY);
  } catch {
    // almacenamiento bloqueado: el OAuth vuelve al editor, como antes
  }
}

export function oauthBelongsToWizard(agentId: string): boolean {
  try {
    return window.sessionStorage.getItem(WIZARD_KEY) === agentId;
  } catch {
    return false;
  }
}

export interface McpOauthParams {
  result: string | null;
  provider: string | null;
  reason: string | null;
  ticket: string | null;
}

export function readMcpOauth(q: URLSearchParams): McpOauthParams {
  return { result: q.get('mcp_oauth'), provider: q.get('provider'), reason: q.get('reason'), ticket: q.get('ticket') };
}

export function isMcpOauthReturn(p: McpOauthParams): boolean {
  return p.result === 'pending' || p.result === 'error';
}

/** Los mismos parámetros como query string (para reenviarlos al asistente). */
export function mcpOauthQuery(p: McpOauthParams): string {
  const q = new URLSearchParams();
  for (const [k, v] of [['mcp_oauth', p.result], ['provider', p.provider], ['reason', p.reason], ['ticket', p.ticket]] as const) {
    if (v) q.set(k, v);
  }
  return q.toString();
}

/**
 * Completa el OAuth (ticket de un solo uso) y devuelve el aviso a mostrar. Nunca repite texto arbitrario
 * de la URL en el aviso.
 */
export async function completeMcpOauth(
  agentId: string,
  p: McpOauthParams,
  t: (key: string, values?: Record<string, string | number>) => string
): Promise<{ text: string; connected: boolean }> {
  const providerId = p.provider ?? '';
  const validProvider = /^[a-z0-9_-]{1,50}$/.test(providerId);
  const name = providerId === 'dropi' ? 'Dropi' : validProvider ? providerId : t('agents.tools.mcp.provider.mcpOauthGenericProvider');
  const msg = (key: string) => t(`agents.tools.mcp.provider.${key}`, { name });
  if (p.result === 'error') {
    const key = p.reason === 'access_denied' ? 'mcpOauthToastDenied' : p.reason === 'session_expired' ? 'mcpOauthToastExpired' : 'mcpOauthToastError';
    return { text: msg(key), connected: false };
  }
  if (!p.ticket || !validProvider) return { text: msg('mcpOauthToastError'), connected: false };
  try {
    await api.post(`/api/agents/${agentId}/tools/mcp/${providerId}/oauth/complete`, { ticket: p.ticket });
    return { text: msg('mcpOauthToastConnected'), connected: true };
  } catch (err) {
    const code = err instanceof ApiError ? err.code : undefined;
    return { text: msg(code === 'CONNECT_SESSION_EXPIRED' ? 'mcpOauthToastExpired' : 'mcpOauthToastError'), connected: false };
  }
}
