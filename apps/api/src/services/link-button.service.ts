/**
 * web-78: herramienta "Botón con enlace" (`link_button`, pedido de El Baulito). El dueño la activa en
 * Herramientas con un texto de botón por defecto y una lista de enlaces permitidos; el modelo la llama con
 * `texto`, `url` y `texto_boton` opcional.
 *
 * - El servidor rechaza todo enlace fuera de la lista (@gensmart/shared `allowedLinkUrl`): protege contra
 *   enlaces inventados por el modelo o metidos por el cliente en la conversación.
 * - WhatsApp: mensaje interactivo `cta_url` (`sendCtaUrlMessage`, el mismo de la derivación). Si Meta lo
 *   rechaza (ventana de 24 h, error de interactivos…), se manda el texto con el enlace al final.
 * - Web: el widget lee la fila (long-poll) y dibuja el botón desde `metadata.link_button`.
 * - El mensaje se guarda con `content` = el texto (sin el enlace) y `metadata.link_button = { url, text }`.
 * - Cupo del plan: no se cuenta aquí. La respuesta del agente se cuenta una vez en el worker (web-76).
 */
import {
  LINK_BUTTON_BODY_MAX,
  LINK_BUTTON_TOOL_NAME,
  allowedLinkUrl,
  linkButtonText,
  readLinkButtonConfig,
} from '@gensmart/shared';
import type { ToolDefinition } from './llm.service';
import { query } from '../config/database';
import { sendCtaUrlMessage, sendTextMessage } from './whatsapp.service';
import { deliveryErrorFrom, recordSendOutcome, type SendOutcome } from './whatsapp-delivery.service';

/**
 * Lo que ve el modelo. Estable: sin datos de la conversación ni de la configuración (la lista permitida no
 * va aquí), para no romper el caché de herramientas (web-76c/76d).
 */
export const linkButtonToolDef: ToolDefinition = {
  name: LINK_BUTTON_TOOL_NAME,
  description: [
    'Send the customer a message with a button that opens a web page (for example "Compra aquí").',
    'Use it when the customer wants to buy, see the catalog or go to one of the business pages you have links for.',
    'Do not use it in every message, and send at most one button per message.',
    'Only links the business allowed work; any other link is rejected and you must answer without a button.',
    'Write the message in `texto` (the customer sees it above the button); do not repeat it afterwards.',
  ].join(' '),
  parameters: {
    type: 'object',
    properties: {
      texto: {
        type: 'string',
        description: `Message shown with the button, in the customer's language (max ${LINK_BUTTON_BODY_MAX} characters).`,
      },
      url: {
        type: 'string',
        description: 'Full https:// link the button opens. Must be one of the business pages.',
      },
      texto_boton: {
        type: 'string',
        description: 'Optional button label (max 20 characters). Leave it out to use the default one.',
      },
    },
    required: ['texto', 'url'],
  },
};

export interface LinkButtonContext {
  conversationId: string;
  organizationId: string;
  channel: string;
  /** La configuración de la herramienta `link_button` del agente (la primera activa). */
  config: unknown;
  // WhatsApp
  phoneNumberId?: string;
  accessToken?: string;
  contactPhone?: string;
}

export interface LinkButtonResult {
  success: boolean;
  /** Lo que ve el modelo como resultado. */
  message: string;
  /** Lo que se guardó (para las pruebas y la vista previa). */
  sent?: { url: string; text: string; body: string; via: 'cta_url' | 'text' | 'web' };
}

export interface LinkButtonSenders {
  sendCta: typeof sendCtaUrlMessage;
  sendText: typeof sendTextMessage;
  persist: (conversationId: string, organizationId: string, content: string, metadata: Record<string, unknown>, outcome: SendOutcome | null) => Promise<void>;
}

const REJECTED =
  'Error: that link is not one of the business pages allowed for buttons, so no button was sent. Answer the customer normally, without a button and without that link.';

/** Valida lo que pide el modelo contra la configuración. Pura: se prueba sin base ni red. */
export function prepareLinkButton(
  args: Record<string, unknown>,
  config: unknown
): { ok: true; url: string; text: string; body: string } | { ok: false; message: string } {
  const cfg = readLinkButtonConfig(config);
  const body = typeof args['texto'] === 'string' ? args['texto'].trim() : '';
  if (!body) return { ok: false, message: 'Error: `texto` is required. Answer the customer normally, without a button.' };
  if (body.length > LINK_BUTTON_BODY_MAX) {
    return { ok: false, message: `Error: \`texto\` is too long (max ${LINK_BUTTON_BODY_MAX} characters). Call the tool again with a shorter text.` };
  }
  const url = allowedLinkUrl(typeof args['url'] === 'string' ? args['url'] : '', cfg.allowedLinks);
  if (!url) return { ok: false, message: REJECTED };
  return { ok: true, url, body, text: linkButtonText(args['texto_boton'], cfg.defaultButtonText) };
}

/** Texto de respaldo cuando WhatsApp no acepta el interactivo: el mensaje con el enlace al final. */
export function linkButtonFallbackText(body: string, url: string): string {
  return `${body}\n\n${url}`;
}

async function persistLinkButtonMessage(
  conversationId: string,
  organizationId: string,
  content: string,
  metadata: Record<string, unknown>,
  outcome: SendOutcome | null
): Promise<void> {
  const msgResult = await query<{ id: string; created_at: string }>(
    `INSERT INTO messages (conversation_id, role, content, metadata, created_at)
     VALUES ($1, 'assistant', $2, $3, NOW())
     RETURNING id, created_at`,
    [conversationId, content, JSON.stringify(metadata)]
  );
  const row = msgResult.rows[0];
  if (outcome && row) await recordSendOutcome(row.id, outcome);
  await query(
    `UPDATE conversations
     SET last_message_at = NOW(), message_count = message_count + 1, updated_at = NOW()
     WHERE id = $1`,
    [conversationId]
  );
  try {
    const { getIO } = await import('../config/websocket');
    const io = getIO();
    const payload = {
      conversationId,
      messages: [{ id: row?.id, role: 'assistant', content, metadata, createdAt: row?.created_at }],
    };
    io.to(`org:${organizationId}`).emit('message:new', payload);
    io.to(`conv:${conversationId}`).emit('message:new', payload);
  } catch {
    // WebSocket may not be initialized — non-fatal
  }
}

const DEFAULT_SENDERS: LinkButtonSenders = {
  sendCta: sendCtaUrlMessage,
  sendText: sendTextMessage,
  persist: persistLinkButtonMessage,
};

const SENT_MESSAGE =
  'The message with the button was sent. Do not repeat its text or the link; continue with at most ONE short sentence (or a short question) in the customer\'s language. Do not say where the button is.';

export async function handleSendLinkButton(
  args: Record<string, unknown>,
  context: LinkButtonContext,
  senders: LinkButtonSenders = DEFAULT_SENDERS
): Promise<LinkButtonResult> {
  const prepared = prepareLinkButton(args, context.config);
  if (!prepared.ok) return { success: false, message: prepared.message };
  const { url, text, body } = prepared;
  const metadata = { link_button: { url, text } };

  if (context.channel === 'web') {
    await senders.persist(context.conversationId, context.organizationId, body, metadata, null);
    return { success: true, message: SENT_MESSAGE, sent: { url, text, body, via: 'web' } };
  }

  if (context.channel !== 'whatsapp') {
    return { success: false, message: 'Buttons are not available on this channel. Answer normally; you may include the link in your text.' };
  }
  if (!context.phoneNumberId || !context.accessToken || !context.contactPhone) {
    return { success: false, message: 'Could not send the button. Answer the customer normally, without a button.' };
  }

  try {
    const res = await senders.sendCta(context.phoneNumberId, context.accessToken, context.contactPhone, body, text, url);
    await senders.persist(context.conversationId, context.organizationId, body, metadata, { ok: true, externalId: res.messageId });
    return { success: true, message: SENT_MESSAGE, sent: { url, text, body, via: 'cta_url' } };
  } catch (ctaErr) {
    console.warn(`[link-button] cta_url rejected for conversation ${context.conversationId}: ${(ctaErr as Error).message}`);
  }

  // Respaldo: el texto con el enlace al final, como mensaje normal. El contenido guardado sigue siendo el
  // texto; el enlace queda en metadata (la Bandeja muestra el botón).
  try {
    const res = await senders.sendText(context.phoneNumberId, context.accessToken, context.contactPhone, linkButtonFallbackText(body, url));
    await senders.persist(context.conversationId, context.organizationId, body, { link_button: { url, text, fallback: 'text' } }, { ok: true, externalId: res.messageId });
    return {
      success: true,
      message: 'WhatsApp did not accept the button, so the message was sent as text with the link at the end. Do not repeat the text or the link; continue with at most ONE short sentence.',
      sent: { url, text, body, via: 'text' },
    };
  } catch (textErr) {
    console.error(`[link-button] Text fallback failed for conversation ${context.conversationId}: ${(textErr as Error).message}`);
    await senders
      .persist(context.conversationId, context.organizationId, body, metadata, { ok: false, error: deliveryErrorFrom(textErr, 'whatsapp') })
      .catch((err) => console.error('[link-button] Failed to persist failed send:', (err as Error).message));
    return { success: false, message: 'Could not send the message with the button. Answer the customer normally, without a button.' };
  }
}
