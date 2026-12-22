/**
 * web-98: envío de un bloque de texto del agente al canal de la conversación. Salió de
 * workers/message.worker.ts (sin cambiar su comportamiento) para que el seguimiento proactivo lo reuse.
 */
import { query } from '../config/database';
import { sendReplyButtonsMessage, sendTextMessage, resolveAccessToken, type ReplyButton } from './whatsapp.service';
import {
  sendTextMessage as sendMessengerTextMessage,
  resolveAccessToken as resolveMessengerAccessToken,
} from './messenger.service';
import {
  sendTextMessage as sendInstagramTextMessage,
  resolveAccessToken as resolveInstagramAccessToken,
  resolveInstagramId,
  InstagramMessagingDisabledError,
} from './instagram.service';
import { sendTelegramMessage, resolveBotToken as resolveTelegramBotToken } from './telegram.service';
import { sendEmailToConversation } from './email.service';
import { observeSend } from './channel-health.service';
import { deliveryErrorFrom, type SendOutcome } from './whatsapp-delivery.service';

/** Lo que el envío necesita de la conversación. */
export interface ChannelSendConversation {
  channel: string;
  contact_id: string | null;
}

/**
 * Delivers one assistant text block to the conversation channel. Used for the
 * final answer AND for the intermediate text the model writes before tools run
 * (order: intermediate text -> media -> final text).
 */
export async function sendToChannel(
  conv: ChannelSendConversation,
  conversationId: string,
  agentId: string,
  text: string,
  /** web-104: botones de respuesta rápida. Solo WhatsApp los muestra; los demás canales reciben el texto. */
  options: { replyButtons?: ReplyButton[] } = {}
): Promise<SendOutcome | null> {
  // web-48: solo WhatsApp devuelve el resultado (wamid o razón de la falla); null = sin estado que guardar
  let outcome: SendOutcome | null = null;
  if (conv.channel === 'whatsapp') {
    try {
      const agentWaResult = await query<{ whatsapp_config: Record<string, unknown> }>(
        'SELECT whatsapp_config FROM agents WHERE id = $1',
        [agentId]
      );
      const waConfig = agentWaResult.rows[0]?.whatsapp_config;

      if (waConfig?.connected && waConfig?.phone_number_id) {
        const contactResult = await query<{ phone: string | null }>(
          'SELECT phone FROM contacts WHERE id = $1',
          [conv.contact_id]
        );
        const phone = contactResult.rows[0]?.phone;

        if (phone) {
          const accessToken = await resolveAccessToken(waConfig);
          const sent = options.replyButtons?.length
            ? await sendReplyButtonsMessage(String(waConfig.phone_number_id), accessToken, phone, text, options.replyButtons)
            : await sendTextMessage(String(waConfig.phone_number_id), accessToken, phone, text);
          outcome = { ok: true, externalId: sent.messageId };
          observeSend(agentId, 'whatsapp', null);
          console.log(`[msg-worker] WhatsApp message sent to ${phone.slice(0, 4)}*** conv: ${conversationId}`);
        } else {
          console.warn(`[msg-worker] No phone for contact — conv: ${conversationId}`);
        }
      } else {
        console.warn(`[msg-worker] WhatsApp not configured for agent ${agentId}`);
      }
    } catch (err) {
      outcome = { ok: false, error: deliveryErrorFrom(err, 'whatsapp') };
      observeSend(agentId, 'whatsapp', err);
      console.error(`[msg-worker] WhatsApp send error for conv ${conversationId}:`, (err as Error).message);
    }
  } else if (conv.channel === 'facebook') {
    try {
      const agentFbResult = await query<{ facebook_config: Record<string, unknown> | null }>(
        'SELECT facebook_config FROM agents WHERE id = $1',
        [agentId]
      );
      const fbConfig = agentFbResult.rows[0]?.facebook_config;

      if (fbConfig?.connected && fbConfig?.page_id) {
        const contactResult = await query<{ facebook_psid: string | null }>(
          'SELECT facebook_psid FROM contacts WHERE id = $1',
          [conv.contact_id]
        );
        const psid = contactResult.rows[0]?.facebook_psid;

        if (psid) {
          const pageToken = resolveMessengerAccessToken(fbConfig);
          await sendMessengerTextMessage(pageToken, psid, text);
          observeSend(agentId, 'facebook', null);
          console.log(`[msg-worker] Messenger message sent to ${psid.slice(0, 4)}*** conv: ${conversationId}`);
        } else {
          console.warn(`[msg-worker] No PSID for contact — conv: ${conversationId}`);
        }
      } else {
        console.warn(`[msg-worker] Messenger not configured for agent ${agentId}`);
      }
    } catch (err) {
      observeSend(agentId, 'facebook', err);
      console.error(`[msg-worker] Messenger send error for conv ${conversationId}:`, (err as Error).message);
    }
  } else if (conv.channel === 'instagram') {
    try {
      const agentIgResult = await query<{ instagram_config: Record<string, unknown> | null }>(
        'SELECT instagram_config FROM agents WHERE id = $1',
        [agentId]
      );
      const igConfig = agentIgResult.rows[0]?.instagram_config;

      if (igConfig?.connected && igConfig?.instagram_id) {
        const contactResult = await query<{ instagram_psid: string | null }>(
          'SELECT instagram_psid FROM contacts WHERE id = $1',
          [conv.contact_id]
        );
        const igsid = contactResult.rows[0]?.instagram_psid;

        if (igsid) {
          await sendInstagramTextMessage(
            resolveInstagramAccessToken(igConfig),
            resolveInstagramId(igConfig),
            igsid,
            text
          );
          observeSend(agentId, 'instagram', null);
          console.log(`[msg-worker] Instagram message sent to ${igsid.slice(0, 4)}*** conv: ${conversationId}`);
        } else {
          console.warn(`[msg-worker] No IGSID for contact — conv: ${conversationId}`);
        }
      } else {
        console.warn(`[msg-worker] Instagram not configured for agent ${agentId}`);
      }
    } catch (err) {
      if (err instanceof InstagramMessagingDisabledError) {
        console.warn(`[msg-worker] Instagram: cliente no activó "Permitir acceso a mensajes" — conv: ${conversationId}`);
      } else {
        observeSend(agentId, 'instagram', err);
        console.error(`[msg-worker] Instagram send error for conv ${conversationId}:`, (err as Error).message);
      }
    }
  } else if (conv.channel === 'telegram') {
    try {
      const agentTgResult = await query<{ telegram_config: Record<string, unknown> | null }>(
        'SELECT telegram_config FROM agents WHERE id = $1',
        [agentId]
      );
      const tgConfig = agentTgResult.rows[0]?.telegram_config;

      if (tgConfig?.connected && tgConfig?.bot_id) {
        const contactResult = await query<{ telegram_chat_id: string | null }>(
          'SELECT telegram_chat_id FROM contacts WHERE id = $1',
          [conv.contact_id]
        );
        const chatId = contactResult.rows[0]?.telegram_chat_id;

        if (chatId) {
          await sendTelegramMessage(resolveTelegramBotToken(tgConfig), chatId, text);
          observeSend(agentId, 'telegram', null);
          console.log(`[msg-worker] Telegram message sent to ${chatId.slice(0, 4)}*** conv: ${conversationId}`);
        } else {
          console.warn(`[msg-worker] No chat_id for contact — conv: ${conversationId}`);
        }
      } else {
        console.warn(`[msg-worker] Telegram not configured for agent ${agentId}`);
      }
    } catch (err) {
      observeSend(agentId, 'telegram', err);
      console.error(`[msg-worker] Telegram send error for conv ${conversationId}:`, (err as Error).message);
    }
  } else if (conv.channel === 'email') {
    try {
      await sendEmailToConversation(conversationId, agentId, text);
      console.log(`[msg-worker] Email reply sent — conv: ${conversationId}`);
    } catch (err) {
      console.error(`[msg-worker] Email send error for conv ${conversationId}:`, (err as Error).message);
    }
  }
  // web-76: la web no se envía aquí. El widget lee la base (long-poll) y la Bandeja recibe la fila con
  // su id en notifyClients. Aquí se emitía un `message:new` sin id a `conv:`, y la Bandeja (que se une
  // a esa sala) lo pintaba como un mensaje más: la misma respuesta dos veces hasta recargar.
  return outcome;
}
