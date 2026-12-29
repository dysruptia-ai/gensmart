/**
 * web-110: "ya se le envió el link de compra". Cuando el cliente ya tiene un link para pagar, pudo comprar sin
 * que GenSmart se entere: el seguimiento le escribe como mucho una vez más, sin ofrecer productos. Vale para
 * todas las tiendas y sin IA. También detecta a quien después del link dice que ya compró.
 */
import { query } from '../config/database';
import { notRevokedSql } from './team-messages';

/** Un link (o un "ya compré") deja de contar a los 7 días, igual que un pedido (`GOAL_ORDER_DAYS`). */
export const PURCHASE_LINK_DAYS = 7;
const DAY_MS = 86_400_000;

// ── Links de compra ──────────────────────────────────────────────────────────

/** Rutas de carrito o checkout, como parte completa de la ruta ("/carritos-de-bebe" no cuenta). */
const PURCHASE_PATHS = new Set(['checkout', 'checkouts', 'cart', 'carrito', 'carrinho', 'finalizar-compra', 'finalizar-pedido', 'order-pay']);
/** Solo con un número o parámetros después: "/pago/8812" sí, "/pago" puede ser la página de medios de pago. */
const PAYMENT_PATHS = new Set(['pay', 'payment', 'pagar', 'pago']);
/** Páginas de contenido: "/blog/checkout" no es un link de compra. */
const CONTENT_PATHS = new Set(['blog', 'blogs', 'docs', 'help', 'ayuda', 'faq', 'pages', 'noticias', 'news']);
/** Páginas de pago conocidas. */
const PAYMENT_HOST_RE =
  /^(?:checkout|pay)\.|^(?:buy|invoice)\.stripe\.com$|^mpago\.(?:la|li)$|^link\.mercadopago\.|^payco\.link$|^paypal\.me$|^pag\.ae$/;
const URL_RE = /(?<![@\w.-])(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?][^\s<>"'`)\]}]*)?/gi;

/** El primer link de compra de un texto, sin sus parámetros ("tienda.co/checkout"), o null. */
export function purchaseUrlIn(text: string): string | null {
  for (const [match] of text.matchAll(URL_RE)) {
    let url: URL;
    try {
      url = new URL(/^https?:/i.test(match) ? match : `https://${match}`);
    } catch {
      continue;
    }
    const host = url.hostname.replace(/^www\./, '');
    const segments = url.pathname.toLowerCase().split('/').filter(Boolean);
    // wompi.co/l/… es un link de pago; "checkout.wompi.co" ya cuenta por el subdominio
    if ((PAYMENT_HOST_RE.test(host) && (segments.length > 0 || url.search)) || (host === 'wompi.co' && segments[0] === 'l')) return host;
    const at = segments.slice(0, 2).findIndex((s, i) => {
      if (i > 0 && CONTENT_PATHS.has(segments[0]!)) return false;
      if (PURCHASE_PATHS.has(s)) return true;
      // Tiendanube: el carrito es /comprar/
      if (s === 'comprar') return i === segments.length - 1;
      return PAYMENT_PATHS.has(s) && (/\d/.test(segments[i + 1] ?? '') || url.search.length > 1);
    });
    if (at >= 0) return `${host}/${segments[at]}`;
    if (url.searchParams.has('add-to-cart') || url.searchParams.has('pay_for_order')) return host;
  }
  return null;
}

/** Los campos con que las tiendas devuelven el link: checkout_url (Tiendanube), payment_url (WooCommerce, Venndelo), invoiceUrl (Shopify)… */
const RESULT_LINK_RE =
  /\b(?:abandoned_?)?(?:checkout_?(?:url|link)|payment_?(?:url|link)|pay_?(?:url|link)|invoice_?url|(?:link|url|enlace)_?(?:de_?)?pago)["']?\s*[:=]\s*["']?https?:/i;

/** ¿El resultado de una herramienta trae un link para pagar? */
export const hasPurchaseLinkField = (result: string): boolean => RESULT_LINK_RE.test(result.replace(/\\/g, ''));

// ── "Ya compré" ──────────────────────────────────────────────────────────────

const PROBLEM_RE = /\b(error|errores|rechaz\w*|declin\w*|failed|no (me )?(deja|dejo|pasa|paso|funciona|carga|sale))\b/;
const DOUBT_RE =
  /\b(no|nunca|aun|todavia|cuando|si|not|never|havent|didnt|when|if|once|after|before|antes|una vez|(ano|mes|semana) pasad[oa]|last)\b/;
const THING = '(?:pedido|compra|pago|orden|transferencia)';
const BOUGHT_RE = new RegExp(
  [
    `\\bya (?:(?:lo|la|los|las|le|les|te|se|me|todo) ){0,2}(?:compre|pague|he comprado|he pagado|(?:hice|realice|complete|finalice|termine) (?:el|la|mi|un|una) ${THING})\\b`,
    `\\bya (?:lo|la|los|las) pedi\\b`,
    `\\b(?:acabo de|recien) (?:comprar|pagar|compre|pague|(?:hacer|realizar|completar|hice) (?:el|la|mi|un|una) ${THING})`,
    `\\bya (?:esta|quedo|fue) (?:pagad[oa]|comprad[oa]|pago)\\b`,
    `\\b${THING} (?:ya )?(?:esta )?(?:hech[oa]|realizad[oa]|completad[oa])\\b`,
    `\\b(?:already|just) (?:bought|paid|ordered|purchased|placed (?:the|my|an) order|completed (?:the|my) (?:purchase|order|payment))\\b`,
    `\\bi (?:have )?placed (?:the|my|an) order\\b`,
    `\\bja (?:comprei|paguei|fiz (?:o|a|meu|minha) (?:pedido|compra|pagamento))\\b`,
  ].join('|')
);

/**
 * ¿El cliente dice que ya compró? Conservador: con una negación, una condición, una pregunta o un problema de
 * pago, no; esos casos los lee la IA en la misma llamada del seguimiento.
 */
export function saysAlreadyBought(text: string): boolean {
  const plain = text
    .toLowerCase()
    .replace(/(?<!\p{L})sí(?!\p{L})/gu, ' ')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/['’]/g, '');
  if (PROBLEM_RE.test(plain)) return false;
  return plain
    .split(/(?<=[.!?;\n])|(?=¿)/)
    .flatMap((sentence) => {
      const clauses = sentence.split(',');
      // En "ya pagué, cuándo llega?" solo la última parte es la pregunta
      return sentence.trimEnd().endsWith('?') ? (sentence.includes('¿') ? [] : clauses.slice(0, -1)) : clauses;
    })
    .some((clause) => BOUGHT_RE.test(clause) && !DOUBT_RE.test(clause));
}

// ── Conversación ─────────────────────────────────────────────────────────────

export interface PurchaseLink {
  /** `tool`: lo devolvió una herramienta. `url`: iba en un mensaje. `followup`: el ciclo anterior ya le preguntó por su compra. */
  source: 'tool' | 'url' | 'followup';
  /** El nombre de la herramienta o el link sin parámetros. */
  detail: string | null;
  at: string;
}

export interface PurchaseLinkState extends PurchaseLink {
  /** Ya se le escribió una vez después del link en este ciclo: no se le escribe más. */
  used: boolean;
}

interface MessageRow {
  id: string;
  role: 'user' | 'assistant' | 'human';
  content: string;
  created_at: Date;
  trace: unknown;
  button_url: string | null;
  proactive: { cycle?: number; purchaseLink?: boolean } | null;
}

async function messagesSince(conversationId: string, since: Date): Promise<MessageRow[]> {
  return (
    await query<MessageRow>(
      `SELECT id, role, content, created_at, metadata->'toolTrace' AS trace, metadata->'link_button'->>'url' AS button_url, metadata->'proactive' AS proactive
       FROM messages
       WHERE conversation_id = $1 AND role IN ('user', 'assistant', 'human') AND created_at >= $2 AND ${notRevokedSql()}
       ORDER BY created_at, id`,
      [conversationId, since.toISOString()]
    )
  ).rows;
}

/** El link de compra de un mensaje del negocio (agente o asesor), o null. */
function linkOf(m: Pick<MessageRow, 'role' | 'content' | 'trace' | 'button_url'>): Pick<PurchaseLink, 'source' | 'detail'> | null {
  if (m.role === 'user') return null;
  for (const iteration of Array.isArray(m.trace) ? (m.trace as Array<{ calls?: Array<{ name?: unknown; result?: unknown }> }>) : []) {
    const call = iteration?.calls?.find((c) => typeof c.result === 'string' && hasPurchaseLinkField(c.result));
    if (call) return { source: 'tool', detail: String(call.name ?? '').replace(/^mcp_/, '') || null };
  }
  const url = purchaseUrlIn(`${m.content ?? ''} ${m.button_url ?? ''}`);
  return url ? { source: 'url', detail: url } : null;
}

/**
 * El link de compra del ciclo actual, o null. Si el ciclo anterior terminó preguntando por la compra, el modo
 * sigue: "sí, gracias" no dice si compró.
 */
export async function purchaseLinkState(conversationId: string, cycle: number, lastCustomerAt: Date | null, now: Date): Promise<PurchaseLinkState | null> {
  const previous = await query<{ at: Date | null }>(
    `SELECT MAX(COALESCE(m.created_at, f.sent_at, f.decided_at)) AS at
     FROM agent_followups f LEFT JOIN messages m ON m.id = f.message_id
     WHERE f.conversation_id = $1 AND f.cycle < $2 AND f.status <> 'cancelled'`,
    [conversationId, cycle]
  );
  const recent = (lastCustomerAt ?? now).getTime() - PURCHASE_LINK_DAYS * DAY_MS;
  const rows = await messagesSince(conversationId, new Date(Math.max(recent, previous.rows[0]?.at?.getTime() ?? 0)));
  let found: { link: PurchaseLink; messageId: string } | null = null;
  for (const m of rows) {
    const link = linkOf(m) ?? (m.proactive?.purchaseLink && (m.proactive.cycle ?? 1) < cycle ? { source: 'followup' as const, detail: null } : null);
    if (link) found = { link: { ...link, at: m.created_at.toISOString() }, messageId: m.id };
  }
  if (!found) return null;
  const sent = await query(
    `SELECT 1 FROM agent_followups
     WHERE conversation_id = $1 AND cycle = $2 AND status = 'sent' AND sent_at >= $3 AND message_id IS DISTINCT FROM $4::uuid LIMIT 1`,
    [conversationId, cycle, found.link.at, found.messageId]
  );
  return { ...found.link, used: sent.rows.length > 0 };
}

/** Cuándo dijo el cliente, después de recibir un link de compra, que ya compró (en los últimos 7 días); si no, null. */
export async function selfReportedPurchaseAt(conversationId: string, now: Date): Promise<Date | null> {
  const from = now.getTime() - PURCHASE_LINK_DAYS * DAY_MS;
  let linkAt: number | null = null;
  let at: Date | null = null;
  for (const m of await messagesSince(conversationId, new Date(from - PURCHASE_LINK_DAYS * DAY_MS))) {
    const time = m.created_at.getTime();
    if (m.role !== 'user') {
      if (m.proactive?.purchaseLink || linkOf(m)) linkAt = time;
    } else if (linkAt !== null && time >= from && time - linkAt <= PURCHASE_LINK_DAYS * DAY_MS && saysAlreadyBought(m.content)) {
      at = m.created_at;
    }
  }
  return at;
}
