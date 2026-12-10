import { ToolDefinition } from './llm.service';
import { validateMediaUrl, type MediaType } from './media-validator.service';
import {
  sendImageMessage,
  sendDocumentMessage,
  sendVideoMessage,
} from './whatsapp.service';
import {
  sendImageMessage as sendMessengerImage,
  sendDocumentMessage as sendMessengerDocument,
  sendVideoMessage as sendMessengerVideo,
} from './messenger.service';
import {
  sendTelegramPhoto,
  sendTelegramDocument,
  sendTelegramVideo,
} from './telegram.service';
import { recordSendOutcome } from './whatsapp-delivery.service';
import { query } from '../config/database';
import { redis } from '../config/redis';
import { env } from '../config/env';

// Rate limiting constants
export const MEDIA_RATE_LIMIT = {
  // Per-conversation: prevent LLM loops within a single chat
  perConversation: {
    maxSends: 15,
    windowSeconds: 600,                     // 10 minutes
  },
  // Per-agent (global): prevent cross-conversation abuse
  perAgent: {
    maxSends: 300,
    windowSeconds: 3600,                    // 1 hour
  },
} as const;

/** Tool definition — what the LLM sees */
export const sendMediaToolDef: ToolDefinition = {
  name: 'send_media',
  description: [
    'Send a media file (image, video, or document) to the user during the conversation.',
    'Use this when the user asks to see a product, document, or visual content that you have URLs for.',
    'The media URL must be publicly accessible HTTPS. URLs are typically provided in your system prompt.',
    'Always provide a short, conversational caption describing what the user is about to see.',
    'After calling this tool, continue the conversation naturally — do NOT repeat that you sent the image.',
    // web-76b: varias fotos en una sola vuelta del bucle (cada vuelta reenvía el prompt entero)
    'Si vas a mostrar varios productos, llama a send_media una vez por archivo en la MISMA respuesta (en paralelo), no una por turno.',
  ].join(' '),
  parameters: {
    type: 'object',
    properties: {
      type: {
        type: 'string',
        enum: ['image', 'video', 'document'],
        description: 'Type of media to send',
      },
      url: {
        type: 'string',
        description: 'Public HTTPS URL of the media file',
      },
      caption: {
        type: 'string',
        description: 'Optional short caption to accompany the media (max 1024 characters)',
      },
    },
    required: ['type', 'url'],
  },
};

export interface SendMediaContext {
  conversationId: string;
  agentId: string;
  organizationId: string;
  channel: 'whatsapp' | 'web' | 'facebook' | 'telegram';
  // WhatsApp-specific
  phoneNumberId?: string;
  accessToken?: string;
  contactPhone?: string;
  // Messenger-specific
  pageAccessToken?: string;
  recipientPsid?: string;
  // Telegram-specific
  telegramBotToken?: string;
  telegramChatId?: string;
}

export interface SendMediaResult {
  success: boolean;
  message: string;   // What the LLM sees as tool result
}

export async function handleSendMedia(
  args: { type?: string; url?: string; caption?: string },
  context: SendMediaContext
): Promise<SendMediaResult> {
  const type = args.type as MediaType;
  const url = args.url;
  const caption = args.caption;

  // 1. Validate args
  if (!type || !['image', 'video', 'document'].includes(type)) {
    return { success: false, message: 'Error: Invalid media type. Must be one of: image, video, document.' };
  }
  if (!url || typeof url !== 'string') {
    return { success: false, message: 'Error: Media URL is required.' };
  }
  if (caption && caption.length > 1024) {
    return { success: false, message: 'Error: Caption too long (max 1024 characters).' };
  }

  // 2. Rate limits — check only (GET). web-76a: counters are incremented
  // after a successful send (step 8b), so rejected/failed sends don't count.
  // Two concurrent sends may both pass the check and overshoot the limit by
  // one or two; acceptable for a loop/abuse guard.
  const convKey = `media:rate:conv:${context.conversationId}`;
  const agentKey = `media:rate:agent:${context.agentId}`;

  const convCount = Number(await redis.get(convKey)) || 0;
  if (convCount >= MEDIA_RATE_LIMIT.perConversation.maxSends) {
    await logMediaSend(
      context, type, url, caption, 'rejected_rate_limit', undefined, undefined,
      `Per-conversation rate limit exceeded (${MEDIA_RATE_LIMIT.perConversation.maxSends} per ${MEDIA_RATE_LIMIT.perConversation.windowSeconds}s)`
    );
    return {
      success: false,
      message: mediaPausedMessage(await minutesUntilReset(convKey, MEDIA_RATE_LIMIT.perConversation.windowSeconds)),
    };
  }

  // 3. Rate limit — per agent (all conversations)
  const agentCount = Number(await redis.get(agentKey)) || 0;
  if (agentCount >= MEDIA_RATE_LIMIT.perAgent.maxSends) {
    await logMediaSend(
      context, type, url, caption, 'rejected_rate_limit', undefined, undefined,
      `Per-agent rate limit exceeded (${MEDIA_RATE_LIMIT.perAgent.maxSends} per ${MEDIA_RATE_LIMIT.perAgent.windowSeconds}s)`
    );
    return {
      success: false,
      message: mediaPausedMessage(await minutesUntilReset(agentKey, MEDIA_RATE_LIMIT.perAgent.windowSeconds)),
    };
  }

  // 4. Validate URL (with Redis cache)
  const validation = await validateMediaUrl(url, type);
  if (!validation.valid) {
    await logMediaSend(
      context, type, url, caption, 'rejected_validation', undefined, undefined,
      validation.error ?? validation.errorCode ?? 'Validation failed'
    );
    return {
      success: false,
      message: `Could not send media: ${validation.error ?? 'URL validation failed'}. Please continue the conversation without the media.`,
    };
  }

  // 4b. Resolve the URL we'll actually serve/persist. WebP sources need the
  // proxy to transcode them to JPEG — same route already used for CDNs that
  // serve images as application/octet-stream. Applied consistently for
  // whatsapp and web so both channels render the same converted image.
  const proxiedUrl = `${env.API_URL}/api/media/proxy?url=${encodeURIComponent(url)}`;
  const effectiveUrl = validation.needsConversion ? proxiedUrl : url;

  // 5. Send via channel
  // web-48: el wamid de WhatsApp, para seguir si se entregó
  let waMessageId: string | null = null;
  try {
    if (context.channel === 'whatsapp') {
      if (!context.phoneNumberId || !context.accessToken || !context.contactPhone) {
        throw new Error('WhatsApp context missing (phoneNumberId, accessToken, or contactPhone)');
      }

      if (type === 'image') {
        // Route through our proxy so Meta sees image/jpeg or image/png even
        // when the upstream CDN serves the file as application/octet-stream
        // (or when the source is WebP and needs transcoding to JPEG).
        waMessageId = (await sendImageMessage(context.phoneNumberId, context.accessToken, context.contactPhone, proxiedUrl, caption)).messageId;
      } else if (type === 'document') {
        waMessageId = (await sendDocumentMessage(context.phoneNumberId, context.accessToken, context.contactPhone, url, undefined, caption)).messageId;
      } else if (type === 'video') {
        waMessageId = (await sendVideoMessage(context.phoneNumberId, context.accessToken, context.contactPhone, url, caption)).messageId;
      }
    } else if (context.channel === 'facebook') {
      if (!context.pageAccessToken || !context.recipientPsid) {
        throw new Error('Messenger context missing (pageAccessToken or recipientPsid)');
      }

      if (type === 'image') {
        await sendMessengerImage(context.pageAccessToken, context.recipientPsid, proxiedUrl, caption);
      } else if (type === 'document') {
        await sendMessengerDocument(context.pageAccessToken, context.recipientPsid, url, caption);
      } else if (type === 'video') {
        await sendMessengerVideo(context.pageAccessToken, context.recipientPsid, url, caption);
      }
    } else if (context.channel === 'telegram') {
      if (!context.telegramBotToken || !context.telegramChatId) {
        throw new Error('Telegram context missing (telegramBotToken or telegramChatId)');
      }

      if (type === 'image') {
        await sendTelegramPhoto(context.telegramBotToken, context.telegramChatId, proxiedUrl, caption);
      } else if (type === 'document') {
        await sendTelegramDocument(context.telegramBotToken, context.telegramChatId, url, caption);
      } else if (type === 'video') {
        await sendTelegramVideo(context.telegramBotToken, context.telegramChatId, url, caption);
      }
    } else if (context.channel !== 'web') {
      throw new Error(`Unsupported channel: ${context.channel}`);
    }
    // For web channel: no external API call needed; persisting the message below
    // and emitting via WebSocket is sufficient for the widget to render it.

    // 6. Persist as an assistant message with media metadata
    const msgResult = await query<{ id: string; created_at: string }>(
      `INSERT INTO messages (conversation_id, role, content, metadata, created_at)
       VALUES ($1, 'assistant', $2, $3, NOW())
       RETURNING id, created_at`,
      [
        context.conversationId,
        caption ?? '',
        JSON.stringify({
          media: { type, url: effectiveUrl, caption: caption ?? null },
          mimeType: validation.mimeType,
          sizeBytes: validation.sizeBytes,
        }),
      ]
    );

    if (context.channel === 'whatsapp' && msgResult.rows[0]) {
      await recordSendOutcome(msgResult.rows[0].id, { ok: true, externalId: waMessageId });
    }

    // 7. Update conversation last_message_at
    await query(
      `UPDATE conversations
       SET last_message_at = NOW(), message_count = message_count + 1, updated_at = NOW()
       WHERE id = $1`,
      [context.conversationId]
    );

    // 8. Emit WebSocket event for real-time dashboard update
    try {
      const { getIO } = await import('../config/websocket');
      const io = getIO();
      const msgRow = msgResult.rows[0];
      const payload = {
        conversationId: context.conversationId,
        messages: [{
          id: msgRow?.id,
          role: 'assistant',
          content: caption ?? '',
          metadata: {
            media: { type, url: effectiveUrl, caption: caption ?? null },
            mimeType: validation.mimeType,
          },
          createdAt: msgRow?.created_at,
        }],
      };
      io.to(`org:${context.organizationId}`).emit('message:new', payload);
      io.to(`conv:${context.conversationId}`).emit('message:new', payload);
    } catch {
      // WebSocket may not be initialized — non-fatal
    }

    // 8b. Count the send only now that it went out (web-76a).
    await countMediaSend(convKey, MEDIA_RATE_LIMIT.perConversation.windowSeconds);
    await countMediaSend(agentKey, MEDIA_RATE_LIMIT.perAgent.windowSeconds);

    // 9. Log the successful send
    await logMediaSend(context, type, url, caption, 'sent', validation.sizeBytes, validation.mimeType);

    return {
      success: true,
      message: `Media sent successfully (${type}). Continue the conversation naturally.`,
    };
  } catch (err) {
    const errorMsg = (err as Error).message ?? 'Unknown error';
    await logMediaSend(context, type, url, caption, 'failed', validation.sizeBytes, validation.mimeType, errorMsg);
    return {
      success: false,
      message: `Could not send media: ${errorMsg}. Continue the conversation without the media.`,
    };
  }
}

async function countMediaSend(key: string, windowSeconds: number): Promise<void> {
  try {
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, windowSeconds);
    }
  } catch (err) {
    // The media already went out — a counter failure must not report it as failed.
    console.error('[send-media] Failed to count media send:', (err as Error).message);
  }
}

/** Minutes (rounded up) until the window behind `key` frees up. */
async function minutesUntilReset(key: string, windowSeconds: number): Promise<number> {
  const ttl = await redis.ttl(key);
  const seconds = ttl > 0 ? ttl : windowSeconds;
  return Math.max(1, Math.ceil(seconds / 60));
}

/**
 * Tool result when the media window is full. web-76a: the wording must not
 * make the LLM tell the customer about any limit.
 */
export function mediaPausedMessage(minutes: number): string {
  return [
    'Este envío no salió.',
    'No le menciones al cliente ningún tope ni problema técnico;',
    'describe con texto las prendas o productos restantes (nombre, precio, enlace si lo tienes)',
    `y ofrécele enviarle las fotos en unos ${minutes} minuto${minutes === 1 ? '' : 's'}.`,
  ].join(' ');
}

async function logMediaSend(
  context: SendMediaContext,
  type: string,
  url: string,
  caption: string | undefined,
  status: string,
  sizeBytes?: number,
  mimeType?: string,
  errorMessage?: string
): Promise<void> {
  try {
    await query(
      `INSERT INTO media_send_logs
       (conversation_id, agent_id, organization_id, channel, media_type, media_url, caption, status, error_message, size_bytes, mime_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        context.conversationId,
        context.agentId,
        context.organizationId,
        context.channel,
        type,
        url,
        caption ?? null,
        status,
        errorMessage ?? null,
        sizeBytes ?? null,
        mimeType ?? null,
      ]
    );
  } catch (err) {
    console.error('[send-media] Failed to log media send:', err);
    // Non-fatal — don't break the user-facing flow
  }
}
