/**
 * web-76b: aviso a los superadmins cuando la API de un proveedor de IA rechaza las respuestas de los
 * agentes por saldo agotado o clave inválida, con la clave de la PLATAFORMA (no BYO).
 *
 * El 10 dic. se acabó el crédito de Anthropic y todos los agentes con Claude dejaron de responder sin
 * que nadie se enterara. Una alerta por proveedor cada 30 minutos (candado en Redis), por correo y en la
 * campana de cada superadmin. Sin claves, sin contenido de clientes, sin request_id.
 */
import { systemQuery } from '../config/database';
import { redis } from '../config/redis';
import { sendEmail } from '../config/email';
import { createNotification } from './notification.service';

export type LlmProvider = 'openai' | 'anthropic' | 'openrouter';

export const PROVIDER_ALERT_WINDOW_SECONDS = 30 * 60;

const PROVIDER_LABEL: Record<LlmProvider, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  openrouter: 'OpenRouter',
};

export type ProviderFailureKind = 'no_credit' | 'invalid_key';

/** Saldo agotado o clave inválida; null para cualquier otro error (esos no alertan). */
export function classifyProviderFailure(err: unknown): ProviderFailureKind | null {
  const e = err as { status?: number; code?: string; error?: { error?: { type?: string; code?: string } } } | null;
  const status = e?.status;
  const message = err instanceof Error ? err.message : String(err ?? '');
  const code = e?.code ?? e?.error?.error?.code;
  // Anthropic: 400 invalid_request_error "Your credit balance is too low to access the Anthropic API"
  if (/credit balance is too low/i.test(message)) return 'no_credit';
  // OpenAI: 429 insufficient_quota
  if (code === 'insufficient_quota' || /insufficient_quota/i.test(message)) return 'no_credit';
  // OpenRouter: 402 sin créditos
  if (status === 402) return 'no_credit';
  if (status === 401) return 'invalid_key';
  return null;
}

const REASON_TEXT: Record<ProviderFailureKind, string> = {
  no_credit: 'saldo agotado',
  invalid_key: 'clave inválida (401)',
};

export interface SuperAdmin {
  id: string;
  email: string;
  organizationId: string | null;
}

export interface ProviderAlertDeps {
  redis: Pick<typeof redis, 'set' | 'incr' | 'expire' | 'get' | 'del'>;
  listSuperAdmins: () => Promise<SuperAdmin[]>;
  sendEmail: (msg: { to: string; subject: string; html: string; text: string }) => Promise<unknown>;
  notify: (admin: SuperAdmin, title: string, message: string, provider: LlmProvider) => Promise<unknown>;
  now: () => Date;
}

const defaultDeps: ProviderAlertDeps = {
  redis,
  listSuperAdmins: async () => {
    const res = await systemQuery('super-admins')<{ id: string; email: string; organization_id: string | null }>(
      'SELECT id, email, organization_id FROM users WHERE is_super_admin = true'
    );
    return res.rows.map((r) => ({ id: r.id, email: r.email, organizationId: r.organization_id }));
  },
  sendEmail: (msg) => sendEmail(msg),
  notify: (admin, title, message, provider) =>
    admin.organizationId
      ? createNotification({
          userId: admin.id,
          organizationId: admin.organizationId,
          type: 'llm_provider_down',
          title,
          message,
          data: { provider },
        })
      : Promise.resolve(),
  now: () => new Date(),
};

export function providerAlertText(
  provider: LlmProvider,
  kind: ProviderFailureKind,
  failures: number,
  firstAt: Date,
  now: Date
): { subject: string; body: string } {
  const label = PROVIDER_LABEL[provider];
  const body = [
    `La API de ${label} rechazó las respuestas de los agentes: ${REASON_TEXT[kind]}. Los agentes con modelos de ${label} no están respondiendo.`,
    `Hora: ${now.toISOString()} (UTC).`,
    `Fallas desde la primera (${firstAt.toISOString()}): ${failures}.`,
  ].join('\n');
  return { subject: `[GenSmart] La API de ${label} no está respondiendo (${REASON_TEXT[kind]})`, body };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Registra una falla del LLM. Devuelve 'alerted' si mandó la alerta, 'suppressed' si ya hubo una en
 * los últimos 30 min, 'byo' si la clave era de la organización e 'ignored' si no es saldo ni clave.
 * Nunca lanza: un fallo del aviso no puede tumbar el worker.
 */
export async function reportLlmProviderFailure(
  input: { provider: LlmProvider; err: unknown; byoKey: boolean },
  deps: ProviderAlertDeps = defaultDeps
): Promise<'alerted' | 'suppressed' | 'byo' | 'ignored'> {
  const kind = classifyProviderFailure(input.err);
  if (!kind) return 'ignored';
  // BYO (Enterprise): es la clave de la organización; no es un problema de la plataforma.
  if (input.byoKey) return 'byo';
  try {
    const now = deps.now();
    const countKey = `llm-alert:count:${input.provider}`;
    const firstKey = `llm-alert:first:${input.provider}`;
    await deps.redis.set(firstKey, now.toISOString(), 'EX', 86400, 'NX');
    await deps.redis.incr(countKey);
    await deps.redis.expire(countKey, 86400);

    const lock = await deps.redis.set(
      `llm-alert:lock:${input.provider}`,
      '1',
      'EX',
      PROVIDER_ALERT_WINDOW_SECONDS,
      'NX'
    );
    if (lock !== 'OK') return 'suppressed';

    const failures = Number((await deps.redis.get(countKey)) ?? '1') || 1;
    const firstRaw = await deps.redis.get(firstKey);
    const firstAt = firstRaw ? new Date(firstRaw) : now;
    // La próxima alerta cuenta desde cero.
    await deps.redis.del(countKey, firstKey);

    const { subject, body } = providerAlertText(input.provider, kind, failures, firstAt, now);
    const admins = await deps.listSuperAdmins();
    console.error(`[llm-alert] ${PROVIDER_LABEL[input.provider]}: ${REASON_TEXT[kind]} — alerta a ${admins.length} superadmin(s)`);
    const html = `<p>${body.split('\n').map(escapeHtml).join('</p><p>')}</p>`;
    for (const admin of admins) {
      await deps
        .sendEmail({ to: admin.email, subject, html, text: body })
        .catch((e: unknown) => console.error('[llm-alert] email failed:', (e as Error).message));
      await deps
        .notify(admin, subject.replace(/^\[GenSmart\] /, ''), body, input.provider)
        .catch((e: unknown) => console.error('[llm-alert] notification failed:', (e as Error).message));
    }
    return 'alerted';
  } catch (e) {
    console.error('[llm-alert] could not report provider failure:', (e as Error).message);
    return 'ignored';
  }
}
