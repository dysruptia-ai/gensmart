/**
 * web-76c: precios de los modelos de los agentes, en USD por millón de tokens, para estimar el costo de
 * cada respuesta (`messages.metadata.costUsd`) y el costo IA del mes en Admin › Organizaciones.
 *
 * Verificados el 2026-12-10:
 *  - Anthropic: https://platform.claude.com/docs/en/about-claude/pricing (y la página de prompt caching:
 *    escritura 5 min = 1,25 × entrada, escritura 1 h = 2 × entrada, lectura = 0,1 × entrada).
 *  - OpenAI: https://developers.openai.com/api/docs/pricing (Standard). OpenAI no cobra la escritura en
 *    caché: se usa el precio de entrada.
 *  - OpenRouter: https://openrouter.ai/z-ai/glm-4.6 y https://openrouter.ai/deepseek/deepseek-v3.2. El
 *    precio depende del proveedor que atienda: se usa el más alto de los listados. Sin precio de caché
 *    publicado: lectura y escritura al precio de entrada.
 *
 * Es una estimación: el costo real lo dice la factura del proveedor.
 */

export const LLM_PRICING_VERIFIED_AT = '2026-12-10';

export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

export interface ModelPricing extends ModelPrice {
  source: string;
  /** Precio por encima de un largo de prompt (entrada + lectura + escritura), por petición. */
  longContext?: { overPromptTokens: number; price: ModelPrice };
}

const ANTHROPIC_SRC = 'https://platform.claude.com/docs/en/about-claude/pricing';
const OPENAI_SRC = 'https://developers.openai.com/api/docs/pricing';

export const LLM_PRICING: Record<string, ModelPricing> = {
  // Haiku 5.5: un prompt de más de 100.000 tokens paga el precio largo en toda la petición.
  'claude-haiku-5-5': {
    input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite5m: 0.125, cacheWrite1h: 0.2,
    longContext: {
      overPromptTokens: 100_000,
      price: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite5m: 0.625, cacheWrite1h: 1 },
    },
    source: ANTHROPIC_SRC,
  },
  // Sonnet 5: $2/$10 de lanzamiento quedó como precio estándar (nota 3 de la página); sin recargo por largo.
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite5m: 2.5, cacheWrite1h: 4, source: ANTHROPIC_SRC },
  'claude-haiku-4-5-20251001': { input: 1, output: 5, cacheRead: 0.1, cacheWrite5m: 1.25, cacheWrite1h: 2, source: ANTHROPIC_SRC },
  'claude-sonnet-4-20250514': { input: 3, output: 15, cacheRead: 0.3, cacheWrite5m: 3.75, cacheWrite1h: 6, source: ANTHROPIC_SRC },
  'gpt-4o': { input: 2.5, output: 10, cacheRead: 1.25, cacheWrite5m: 2.5, cacheWrite1h: 2.5, source: OPENAI_SRC },
  'gpt-4o-mini': { input: 0.15, output: 0.6, cacheRead: 0.075, cacheWrite5m: 0.15, cacheWrite1h: 0.15, source: OPENAI_SRC },
  'z-ai/glm-4.6': { input: 0.6, output: 2.2, cacheRead: 0.6, cacheWrite5m: 0.6, cacheWrite1h: 0.6, source: 'https://openrouter.ai/z-ai/glm-4.6' },
  'deepseek/deepseek-v3.2': { input: 0.54, output: 0.96, cacheRead: 0.54, cacheWrite5m: 0.54, cacheWrite1h: 0.54, source: 'https://openrouter.ai/deepseek/deepseek-v3.2' },
};

export interface LlmCallUsage {
  /** Entrada sin caché. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  /** Escritura total en caché; si no hay desglose, se cobra como 5 min. */
  cacheWriteTokens?: number;
  cacheWrite5mTokens?: number;
  cacheWrite1hTokens?: number;
}

/** Costo estimado de UNA llamada al LLM, en USD. Modelo sin precio conocido → null. */
export function estimateLlmCallCostUsd(model: string, usage: LlmCallUsage): number | null {
  const pricing = LLM_PRICING[model];
  if (!pricing) return null;
  const read = usage.cacheReadTokens ?? 0;
  const write = usage.cacheWriteTokens ?? 0;
  const w1h = usage.cacheWrite1hTokens ?? 0;
  const w5m = usage.cacheWrite5mTokens ?? Math.max(write - w1h, 0);
  const promptTokens = usage.inputTokens + read + write;
  const p: ModelPrice =
    pricing.longContext && promptTokens > pricing.longContext.overPromptTokens ? pricing.longContext.price : pricing;
  const usd =
    (usage.inputTokens * p.input +
      usage.outputTokens * p.output +
      read * p.cacheRead +
      w5m * p.cacheWrite5m +
      w1h * p.cacheWrite1h) /
    1_000_000;
  return Math.round(usd * 1e8) / 1e8;
}

/** Alerta a los superadmins cuando el costo IA del mes pasa este porcentaje del precio del plan. */
export const AI_COST_ALERT_THRESHOLD_PERCENT = 30;
