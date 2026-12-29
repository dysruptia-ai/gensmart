import { handleProactiveButtonReply } from '../services/proactive-followup.service';
import { Router, Request, Response, NextFunction } from 'express';
import { clearChannelHealth, forgetChannelHealth } from '../services/channel-health.service';
import { applyWhatsAppStatus, type WhatsAppStatusUpdate } from '../services/whatsapp-delivery.service';
import {
  handleTemplateStatusUpdate,
  phoneIdentityConfig,
  resolvePhoneIdentity,
  type TemplateStatusValue,
} from '../services/whatsapp-templates.service';
import crypto from 'crypto';
import { requireAuth } from '../middleware/auth';
import { orgContext } from '../middleware/orgContext';
import { checkChannelAccess } from '../middleware/planLimits';
import { validateUUID } from '../middleware/validateUUID';
import { query, systemQuery } from '../config/database';
import { withSystemContext } from '../config/rls-context';
import { withOrgOf } from '../services/org-lookup.service';
import { env } from '../config/env';
import { AppError } from '../middleware/errorHandler';
import {
  markAsRead,
  verifyWebhookSignature,
  encryptAccessToken,
  decryptAccessToken,
  getPhoneNumberInfo,
  downloadMedia,
  downloadAudio,
  transcribeAudio,
  resolveAccessToken,
} from '../services/whatsapp.service';
import { createSignupSession, loadSignupSession, deleteSignupSession } from '../services/whatsapp-signup-session.service';
import { pushToBuffer } from '../services/message-buffer.service';
import { enqueueCoexistencePayload } from '../workers/coexistence-sync.worker';
import { HUMAN_IDLE_MINUTES, humanIdleMinutes, isCoexistenceConfig, processEchoPayload } from '../services/coexistence-echo.service';
import { whatsappWebhookSignaturePolicy } from '../services/whatsapp-webhook-policy';
import type { BufferItem } from '../services/message-buffer.service';
import { limitsForAgent } from '@gensmart/shared';
import { checkContactLimit } from '../services/contact.service';
import { notifyContactLimitReached } from '../services/usage.service';
import { findPhoneInPages, safeEqual, tokensForWaba } from '../services/waba-phones';
import { requireRole } from '../middleware/requireRole';
import { whatsappConnectionMode } from '../services/whatsapp-connection-mode';
import { AGENT_ADMIN_ROLES } from '../services/access-rules';
import { isPhoneUniqueViolation, phoneAlreadyConnectedError } from '../services/whatsapp-phone-unique';
import { z } from 'zod';
import {
  assertNotCoexistencePhone,
  completeCoexistenceSignup,
  isCoexistenceField,
  publicCoexistenceSync,
  retryFailedCoexistenceSync,
  storeCoexistenceChange,
} from '../services/whatsapp-coexistence.service';
import { registerReminderReply } from '../services/appointment-replies.service';

const router = Router();

// ── GET /api/whatsapp/webhook ─────────────────────────────────────────────────
// Meta webhook verification challenge
router.get('/webhook', async (req: Request, res: Response): Promise<void> => {
  const mode = req.query['hub.mode'] as string;
  const token = req.query['hub.verify_token'] as string;
  const challenge = req.query['hub.challenge'] as string;

  if (mode !== 'subscribe' || !token || !challenge) {
    res.status(403).json({ error: 'Verification failed' });
    return;
  }

  try {
    // First try: platform-level verify token (global, for Embedded Signup)
    const { getSettingValue } = await import('../services/platform-settings.service');
    let platformVerifyToken = '';
    try {
      platformVerifyToken = await getSettingValue('whatsapp_verify_token');
    } catch {
      // Setting might not exist yet
    }

    if (platformVerifyToken && token === platformVerifyToken) {
      console.log('[whatsapp] Webhook verified via platform verify token');
      res.status(200).send(challenge);
      return;
    }

    // Fallback: per-agent verify token (backward compat with existing agents)
    const result = await systemQuery('webhook-verify')<{ id: string }>(
      `SELECT id FROM agents
       WHERE whatsapp_config->>'verify_token' = $1
         AND (whatsapp_config->>'connected')::boolean = true`,
      [token]
    );

    if (result.rows.length > 0) {
      console.log('[whatsapp] Webhook verified for agent:', result.rows[0]!.id);
      res.status(200).send(challenge);
    } else {
      console.log('[whatsapp] Webhook verification failed — token not found in platform or agents');
      res.status(403).json({ error: 'Verification failed' });
    }
  } catch (err) {
    console.error('[whatsapp] Webhook verification error:', err);
    res.status(403).json({ error: 'Verification failed' });
  }
});

/** Value de un change `messages` del webhook de WhatsApp. */
type WaInboundValue = {
  metadata?: { phone_number_id?: string };
  messages?: Array<{
    id: string;
    from: string;
    type: string;
    text?: { body: string };
    image?: {
      id: string;
      mime_type: string;
      sha256: string;
      caption?: string;
    };
    audio?: {
      id: string;
      mime_type: string;
    };
    referral?: {
      source_url?: string;
      source_type?: string;
      source_id?: string;
      headline?: string;
      body?: string;
      media_type?: string;
      image_url?: string;
      video_url?: string;
      thumbnail_url?: string;
    };
    context?: {
      referred_product?: Record<string, unknown>;
      /** wamid del mensaje al que responde (p. ej. el botón de una plantilla). */
      id?: string;
    };
    /** Respuesta rápida de una plantilla. */
    button?: { text?: string; payload?: string };
    /** Respuesta a un mensaje interactivo (botones de respuesta). */
    interactive?: { type?: string; button_reply?: { id?: string; title?: string } };
    timestamp: string;
  }>;
  statuses?: WhatsAppStatusUpdate[];
};

/** El texto de un botón pulsado (`button.text` o `interactive.button_reply.title`); null si no es un botón. */
export function buttonReplyText(message: { type: string; button?: { text?: string; payload?: string }; interactive?: { type?: string; button_reply?: { title?: string } } }): string | null {
  if (message.type === 'button') return (message.button?.text ?? message.button?.payload ?? '').trim();
  if (message.type === 'interactive' && message.interactive?.type === 'button_reply') return (message.interactive.button_reply?.title ?? '').trim();
  return null;
}

/** Flujo de siempre para un mensaje entrante (el primero del change), sin cambios desde antes de web-48. */
async function processInboundValue(value: WaInboundValue): Promise<void> {
  if (!value.messages?.length) return;
  const message = value.messages[0];
  const phoneNumberId = value.metadata?.phone_number_id;

  // web-99c: el botón de una plantilla (`button`) o de un mensaje interactivo (`button_reply`) es texto del
  // cliente con el texto del botón: entra por el flujo normal, reabre el ciclo y el agente responde.
  const buttonText = buttonReplyText(message);
  if (buttonText !== null) {
    // web-99: el "no" de una plantilla del seguimiento marca además la baja (y el agente solo se despide)
    if (message.type === 'button' && phoneNumberId && message.from) {
      await handleProactiveButtonReply({
        phoneNumberId,
        fromPhone: message.from,
        text: buttonText,
        contextWamid: message.context?.id ?? null,
      });
    }
    if (!buttonText.trim()) return;
    message.type = 'text';
    message.text = { body: buttonText };
  }

  // Handle text and image messages
  if (message.type !== 'text' && message.type !== 'image' && message.type !== 'audio') {
    console.log(`[whatsapp] Skipping unsupported message type: ${message.type}`);
    return;
  }

  const fromPhone = message.from;
  const messageId = message.id;

  if (!fromPhone || !phoneNumberId) return;

  // Capture Meta Ads referral if present (Click-to-WhatsApp Ads)
  const referral = message.referral ?? null;
  const referredProduct = message.context?.referred_product ?? null;

  // Extract content based on message type
  let messageText = '';
  let imageMediaId: string | null = null;
  let imageCaption = '';
  let audioMediaId: string | null = null;

  if (message.type === 'text') {
    messageText = message.text?.body ?? '';
    if (!messageText) return;
  } else if (message.type === 'image') {
    imageCaption = message.image?.caption ?? '';
    imageMediaId = message.image?.id ?? null;

    if (!imageMediaId) {
      console.log('[whatsapp] Image message missing media ID');
      return;
    }

    messageText = imageCaption || '[Image]';
  } else if (message.type === 'audio') {
    audioMediaId = message.audio?.id ?? null;
    if (!audioMediaId) {
      console.log('[whatsapp] Audio message missing media ID');
      return;
    }
    messageText = '[Voice message]';
  }

  // Find active agent by phone_number_id
  const agentResult = await query<{
    id: string;
    organization_id: string;
    message_buffer_seconds: number;
    whatsapp_config: Record<string, unknown>;
    status: string;
  }>(
    `SELECT id, organization_id, message_buffer_seconds, whatsapp_config, status
     FROM agents
     WHERE (whatsapp_config->>'phone_number_id') = $1
       AND (whatsapp_config->>'connected')::boolean = true
       AND status = 'active'
     LIMIT 1`,
    [phoneNumberId]
  );

  const agent = agentResult.rows[0];
  if (!agent) {
    console.log(`[whatsapp] No active agent for phone_number_id: ${phoneNumberId}`);
    return;
  }

  // web-65: límites del agente (el de demo de un socio tiene los de Pro sin importar el plan)
  const orgResult = await query<{ plan: string; partner_demo_of: string | null }>(
    'SELECT o.plan, (SELECT a.partner_demo_of FROM agents a WHERE a.id = $2) AS partner_demo_of FROM organizations o WHERE o.id = $1',
    [agent.organization_id, agent.id]
  );
  const plan = orgResult.rows[0]?.plan ?? 'solo';
  const planLimits = limitsForAgent(orgResult.rows[0]?.plan, orgResult.rows[0]);

  // Download image if this is an image message (gate by plan)
  let imageBufferItem: BufferItem | null = null;
  if (imageMediaId) {
    if (!planLimits.imageVision) {
      // Plan doesn't support image analysis — skip download, notify via buffer
      console.log(`[whatsapp] Org ${agent.organization_id} on ${plan} plan — image vision not available`);
      imageMediaId = null;
      messageText = imageCaption
        ? `${imageCaption}\n\n[The user also sent an image, but image analysis is not available on your current plan. Let them know they can upgrade to Pro for image analysis.]`
        : '[The user sent an image, but image analysis is not available on your current plan. Please let them know they can upgrade to Pro for image analysis.]';
    } else {
      const waConfig = agent.whatsapp_config;
      try {
        const accessToken = await resolveAccessToken(waConfig);
        const media = await downloadMedia(imageMediaId, accessToken);
        imageBufferItem = {
          type: 'image',
          content: imageCaption,
          mimeType: media.mimeType,
          data: media.data,
        };
        console.log(`[whatsapp] Downloaded image: ${media.mimeType}, ${Math.round(media.data.length * 0.75 / 1024)}KB`);
      } catch (err) {
        console.error('[whatsapp] Failed to download image:', (err as Error).message);
        // Continue without image — treat as text-only with caption
      }
    }
  }

  // Download and transcribe audio if this is an audio message (gate by plan)
  let audioTranscription: string | null = null;
  if (audioMediaId) {
    if (!planLimits.voiceMessages) {
      // Plan doesn't support voice messages — skip download, notify via buffer
      console.log(`[whatsapp] Org ${agent.organization_id} on ${plan} plan — voice messages not available`);
      audioMediaId = null;
      messageText = '[The user sent a voice message, but voice messages are not available on your current plan. Please let them know they can type their message instead.]';
    } else {
      const waConfigAudio = agent.whatsapp_config;
      try {
        const accessToken = await resolveAccessToken(waConfigAudio);
        const audio = await downloadAudio(audioMediaId, accessToken);
          console.log(`[whatsapp] Downloaded audio: ${audio.mimeType}, ${Math.round(audio.buffer.length / 1024)}KB`);

          const transcription = await transcribeAudio(audio.buffer, audio.mimeType);
          if (transcription.trim()) {
            audioTranscription = transcription.trim();
            messageText = audioTranscription;
            console.log(`[whatsapp] Audio transcribed: "${audioTranscription.slice(0, 100)}${audioTranscription.length > 100 ? '...' : ''}"`);
          } else {
            console.warn('[whatsapp] Whisper returned empty transcription');
            messageText = '[Voice message — could not transcribe]';
          }
        } catch (err) {
          console.error('[whatsapp] Failed to download/transcribe audio:', (err as Error).message);
          messageText = '[Voice message — transcription failed]';
        }
    }
  }

  // Find or create contact by phone
  const existingContact = await query<{ id: string }>(
    'SELECT id FROM contacts WHERE organization_id = $1 AND phone = $2 LIMIT 1',
    [agent.organization_id, fromPhone]
  );

  let contactId: string;
  if (existingContact.rows[0]) {
    contactId = existingContact.rows[0].id;
    // Also set agent_id if missing
    await query(
      'UPDATE contacts SET agent_id = COALESCE(agent_id, $1), updated_at = NOW() WHERE id = $2',
      [agent.id, contactId]
    );
  } else {
    const newContact = await query<{ id: string }>(
      `INSERT INTO contacts (organization_id, agent_id, phone, source_channel, created_at, updated_at)
       VALUES ($1, $2, $3, 'whatsapp', NOW(), NOW())
       RETURNING id`,
      [agent.organization_id, agent.id, fromPhone]
    );
    contactId = newContact.rows[0]!.id;
    checkContactLimit(agent.organization_id, agent.id)
      .then((res) => {
        if (!res.allowed) {
          notifyContactLimitReached(agent.organization_id, res.current, res.limit, res.demoAgentId).catch((err) =>
            console.error('[contacts] Failed to notify over-limit:', err)
          );
        }
      })
      .catch((err) => console.error('[contacts] Failed to check contact limit:', err));
  }

  // Find or create active conversation.
  // channel_metadata.wa_from is the conversation's immutable sender identity: fromPhone comes from
  // Meta's signed webhook body (message.from), never from the customer's text or the LLM. A
  // conversation is never reused for a different sender, even when the phone-based contact
  // lookup above merged two numbers into one contact (contacts.phone can be overwritten).
  const existingConv = await query<{ id: string; status: string }>(
    `SELECT id, status FROM conversations
     WHERE agent_id = $1 AND contact_id = $2 AND channel = 'whatsapp' AND status != 'closed'
       AND (channel_metadata->>'wa_from' IS NULL OR channel_metadata->>'wa_from' = $3)
     ORDER BY created_at DESC
     LIMIT 1`,
    [agent.id, contactId, fromPhone]
  );

  let convId: string;
  let convStatus: string;

  if (existingConv.rows[0]) {
    convId = existingConv.rows[0].id;
    convStatus = existingConv.rows[0].status;

    // Backfill wa_from on conversations created before it existed (or by other paths): only if
    // missing, never overwritten.
    await query(
      `UPDATE conversations
          SET channel_metadata = COALESCE(channel_metadata, '{}'::jsonb) || jsonb_build_object('wa_from', $1::text)
        WHERE id = $2 AND (channel_metadata->>'wa_from') IS NULL`,
      [fromPhone, convId]
    );

    // If this is the first message with a referral on an existing conv, update channel_metadata
    if (referral) {
      await query(
        `UPDATE conversations SET channel_metadata = COALESCE(channel_metadata, '{}'::jsonb) || $1::jsonb, updated_at = NOW() WHERE id = $2`,
        [JSON.stringify({ referral, referredProduct }), convId]
      );
    }
  } else {
    const channelMeta: Record<string, unknown> = { wa_from: fromPhone };
    if (referral) {
      channelMeta['referral'] = referral;
      if (referredProduct) channelMeta['referredProduct'] = referredProduct;
    }

    const newConv = await query<{ id: string; status: string }>(
      `INSERT INTO conversations (organization_id, agent_id, contact_id, channel, status, channel_metadata, created_at, updated_at)
       VALUES ($1, $2, $3, 'whatsapp', 'active', $4::jsonb, NOW(), NOW())
       RETURNING id, status`,
      [agent.organization_id, agent.id, contactId, JSON.stringify(channelMeta)]
    );
    convId = newConv.rows[0]!.id;
    convStatus = newConv.rows[0]!.status;
  }

  // Mark message as read (fire and forget) — always, regardless of takeover status
  const waConfig = agent.whatsapp_config;
  try {
    const accessToken = await resolveAccessToken(waConfig);
    markAsRead(phoneNumberId, accessToken, messageId).catch(() => {});
  } catch {
    // Ignore token errors for mark-as-read — non-critical
  }

  // During human takeover — save message + notify dashboard, skip LLM
  if (convStatus === 'human_takeover') {
    // web-104: una persona tiene la conversación, pero la confirmación de la cita se guarda igual
    await registerReminderReply(convId, messageText, message.context?.id ?? null);
    console.log(`[whatsapp] Conversation ${convId} in human takeover — saving message, skipping LLM`);

    const userMsgMeta: Record<string, unknown> = {};
    if (imageBufferItem?.data) {
      userMsgMeta['hasImages'] = true;
      userMsgMeta['imageCount'] = 1;
      userMsgMeta['images'] = [{ mimeType: imageBufferItem.mimeType, hasCaption: !!imageBufferItem.content }];
    }
    if (audioTranscription) {
      userMsgMeta['isVoiceMessage'] = true;
    }

    const msgResult = await query<{ id: string; created_at: string }>(
      `INSERT INTO messages (conversation_id, role, content, metadata, created_at)
       VALUES ($1, 'user', $2, $3, NOW())
       RETURNING id, created_at`,
      [convId, messageText, JSON.stringify(userMsgMeta)]
    );

    await query(
      `UPDATE conversations SET last_message_at = NOW(), message_count = message_count + 1, updated_at = NOW() WHERE id = $1`,
      [convId]
    );

    try {
      const { getIO } = await import('../config/websocket');
      const io = getIO();
      io.to(`org:${agent.organization_id}`).emit('message:new', {
        conversationId: convId,
        messages: [{
          id: msgResult.rows[0]!.id,
          role: 'user',
          content: messageText,
          metadata: userMsgMeta,
          createdAt: msgResult.rows[0]!.created_at,
        }],
      });
      io.to(`org:${agent.organization_id}`).emit('conversation:update', {
        conversationId: convId,
        lastMessage: messageText.slice(0, 100),
        updatedAt: new Date().toISOString(),
      });
    } catch {
      // WebSocket not initialized
    }

    return;
  }

  // Receipt time = when the buyer sent it (Meta's signed message.timestamp, seconds → ms), not
  // when the download / transcription finished; pushToBuffer clamps it to now. Missing → now.
  const metaTs = Number(message.timestamp);
  const sentAtMs = Number.isFinite(metaTs) && metaTs > 0 ? metaTs * 1000 : undefined;

  // web-104: a qué mensaje responde (el botón de un recordatorio de cita dice de qué cita es)
  const replyTo = message.context?.id ? { replyTo: message.context.id } : {};

  // Push to message buffer — image, voice transcription, or text
  if (imageBufferItem?.data) {
    await pushToBuffer(convId, agent.id, agent.organization_id, imageBufferItem, agent.message_buffer_seconds, sentAtMs);
  } else if (audioTranscription) {
    const voiceItem: BufferItem = {
      type: 'text',
      content: audioTranscription,
      mimeType: 'audio/voice-transcription',
    };
    await pushToBuffer(convId, agent.id, agent.organization_id, voiceItem, agent.message_buffer_seconds, sentAtMs);
  } else {
    await pushToBuffer(convId, agent.id, agent.organization_id, { type: 'text', content: messageText, ...replyTo }, agent.message_buffer_seconds, sentAtMs);
  }
}

/**
 * web-48: reparte un webhook ya verificado. Todas las entry y changes (antes solo [0][0]), por campo:
 * `messages` con mensajes (flujo de siempre) o con statuses (entregas), y `message_template_status_update`.
 */
export async function dispatchWhatsAppWebhook(parsedBody: Record<string, unknown>): Promise<void> {
  const body = parsedBody as {
    entry?: Array<{
      id?: string;
      changes?: Array<{ field?: string; value?: unknown }>;
    }>;
  };

  // web-48: todas las entry y changes (antes solo [0][0]), separadas por campo
  for (const entry of body?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const field = change?.field ?? 'messages';
      try {
        if (field === 'message_template_status_update') {
          // web-111: una plantilla se busca por su WABA, que puede estar en varias organizaciones
          const wabaId = entry.id;
          if (wabaId) await withSystemContext('webhook-template-status', () => handleTemplateStatusUpdate(wabaId, (change.value ?? {}) as TemplateStatusValue));
          continue;
        }
        // web-94: coexistencia. Solo se guarda crudo (web-95/96 lo procesan)
        if (isCoexistenceField(field)) {
          const payloadId = await withSystemContext('webhook-lookup', () => storeCoexistenceChange(entry.id, field, change.value));
          // web-95: procesar contactos, historial y desconexión. web-96: los ecos del dueño, en el momento
          // (la pausa del agente no puede esperar a un barrido). Solo el campo smb_message_echoes: un
          // `history` con `message_echoes` (archivos del historial) sigue el camino de web-95.
          if (payloadId && field === 'smb_message_echoes') await processEchoPayload(payloadId);
          else if (payloadId) await enqueueCoexistencePayload(payloadId);
          continue;
        }
        if (field !== 'messages') continue;
        const value = (change.value ?? {}) as WaInboundValue;
        if (value.statuses?.length) {
          for (const status of value.statuses) {
            await withSystemContext('webhook-delivery-status', () => applyWhatsAppStatus(value.metadata?.phone_number_id, status));
          }
        }
        if (value.messages?.length) {
          await withOrgOf('whatsappPhoneNumberId', value.metadata?.phone_number_id, () => processInboundValue(value));
        }
      } catch (err) {
        console.error('[whatsapp] Webhook change processing error:', err);
      }
    }
  }
}

// ── POST /api/whatsapp/webhook ────────────────────────────────────────────────
// Handle incoming WhatsApp messages from Meta Cloud API
// Must respond 200 immediately — Meta requires fast acknowledgment
router.post(
  '/webhook',
  async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    // Acknowledge immediately
    res.status(200).json({ status: 'ok' });

    // Process asynchronously
    try {
      // req.body is a Buffer (express.raw registered before express.json in index.ts)
      const rawBuffer: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body));
      const appSecret = env.WHATSAPP_APP_SECRET || env.META_APP_SECRET;
      const policy = whatsappWebhookSignaturePolicy({
        appSecret,
        nodeEnv: env.NODE_ENV,
        allowUnsigned: env.WHATSAPP_ALLOW_UNSIGNED_WEBHOOKS,
      });
      if (policy === 'verify') {
        const signature = req.headers['x-hub-signature-256'] as string;
        if (!signature || !verifyWebhookSignature(rawBuffer, signature, appSecret)) {
          console.warn('[whatsapp] Invalid webhook signature — ignoring');
          return;
        }
      } else if (policy === 'reject') {
        console.error(
          '[whatsapp] No app secret configured — rejecting unsigned webhook (local testing: WHATSAPP_ALLOW_UNSIGNED_WEBHOOKS=true, never in production)'
        );
        return;
      } else {
        console.warn('[whatsapp] No app secret configured — accepting UNSIGNED webhook (WHATSAPP_ALLOW_UNSIGNED_WEBHOOKS, development only)');
      }

      // Parse body from raw buffer
      let parsedBody: Record<string, unknown>;
      try {
        parsedBody = JSON.parse(rawBuffer.toString()) as Record<string, unknown>;
      } catch {
        console.warn('[whatsapp] Failed to parse webhook body');
        return;
      }

      await dispatchWhatsAppWebhook(parsedBody);
    } catch (err) {
      console.error('[whatsapp] Webhook processing error:', err);
    }
  }
);

// ── POST /api/whatsapp/connect ────────────────────────────────────────────────
router.post(
  '/connect',
  requireAuth,
  orgContext,
  requireRole(...AGENT_ADMIN_ROLES),
  checkChannelAccess('whatsapp'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const appSecret = env.WHATSAPP_APP_SECRET || env.META_APP_SECRET;
      const verifyToken = env.WHATSAPP_VERIFY_TOKEN || env.META_VERIFY_TOKEN;
      if (!appSecret || !verifyToken) {
        throw new AppError(503, 'WhatsApp is not configured on this server. Contact support.', 'NOT_CONFIGURED');
      }

      const { agentId, phoneNumberId, wabaId, accessToken } = req.body as {
        agentId: string;
        phoneNumberId: string;
        wabaId: string;
        accessToken: string;
      };

      if (!agentId || !phoneNumberId || !wabaId) {
        throw new AppError(400, 'Missing required fields: agentId, phoneNumberId, wabaId', 'VALIDATION_ERROR');
      }

      // Verify agent belongs to org
      const agentCheck = await query<{ id: string; whatsapp_config: Record<string, unknown> }>(
        'SELECT id, whatsapp_config FROM agents WHERE id = $1 AND organization_id = $2',
        [agentId, req.org!.id]
      );
      if (!agentCheck.rows[0]) {
        throw new AppError(404, 'Agent not found', 'NOT_FOUND');
      }

      // A phone number can only feed one agent (the webhook resolves the agent by
      // phone_number_id). Do not reveal which agent or organization owns it.
      const manualPhoneInUse = await systemQuery('channel-in-use')<{ id: string }>(
        `SELECT id FROM agents
         WHERE whatsapp_config->>'phone_number_id' = $1
           AND id <> $2
         LIMIT 1`,
        [phoneNumberId, agentId]
      );
      if (manualPhoneInUse.rows[0]) {
        throw phoneAlreadyConnectedError();
      }

      // The token comes from the request or from a previous Embedded Signup of this agent.
      // The platform (System User) token is never used to claim a number for a customer.
      let finalAccessToken = accessToken?.trim() ?? '';
      if (!finalAccessToken) {
        const savedEncrypted = agentCheck.rows[0]!.whatsapp_config?.['access_token_encrypted'] as string | undefined;
        if (savedEncrypted) {
          finalAccessToken = decryptAccessToken(savedEncrypted);
        }
      }
      if (!finalAccessToken) {
        throw new AppError(400, 'An access token is required. Provide one or connect with Facebook.', 'VALIDATION_ERROR');
      }

      // web-97b: a WhatsApp Business app (coexistence) number never connects through the normal flow
      await assertNotCoexistencePhone(agentId, phoneNumberId, finalAccessToken);

      // Validate access token by calling Meta API
      let phoneDisplay = phoneNumberId;
      let verifiedName: string | null = null;
      try {
        const info = await getPhoneNumberInfo(phoneNumberId, finalAccessToken);
        phoneDisplay = info.display_phone_number;
        verifiedName = info.verified_name || null;
      } catch {
        throw new AppError(400, 'Invalid access token or phone number ID. Please check your credentials.', 'INVALID_CREDENTIALS');
      }

      // The phone number must belong to the WABA the client declares (waba_id is stored and later
      // used to discover this organization's WABAs).
      // The platform token is known only to the operator (no customer has it), so a connection made
      // with it skips the membership check: its permission on the customer's WABA may not allow listing.
      let usingPlatformToken = false;
      try {
        const { getWhatsAppToken } = await import('../services/platform-settings.service');
        const platformToken = await getWhatsAppToken();
        usingPlatformToken = !!platformToken && safeEqual(finalAccessToken, platformToken);
      } catch {
        usingPlatformToken = false;
      }

      let phoneInWaba = true;
      if (usingPlatformToken) {
        console.log('[whatsapp] connect with platform token: WABA membership check skipped');
      } else {
        const memberToken = finalAccessToken;
        phoneInWaba = await findPhoneInPages(async (after) => {
          const afterParam = after ? `&after=${encodeURIComponent(after)}` : '';
          const phonesRes = await fetch(
            `https://graph.facebook.com/v21.0/${encodeURIComponent(wabaId)}/phone_numbers?fields=id&limit=100${afterParam}`,
            { headers: { Authorization: `Bearer ${memberToken}` } }
          );
          if (!phonesRes.ok) return null;
          const phonesData = await phonesRes.json() as {
            data?: Array<{ id?: string }>;
            paging?: { cursors?: { after?: string }; next?: string };
          };
          return {
            ids: (phonesData.data ?? []).map((p) => String(p.id ?? '')),
            next: phonesData.paging?.next ? (phonesData.paging.cursors?.after ?? null) : null,
          };
        }, phoneNumberId);
      }
      if (!phoneInWaba) {
        throw new AppError(400, 'The phone number does not belong to the given WhatsApp Business Account', 'INVALID_CREDENTIALS');
      }

      const encryptedToken = encryptAccessToken(finalAccessToken);
      const agentVerifyToken = crypto.randomUUID();

      // Build new whatsapp_config
      try {
        await query(
          `UPDATE agents
           SET whatsapp_config = $1::jsonb,
               updated_at = NOW()
           WHERE id = $2`,
          [
            JSON.stringify({
              phone_number_id: phoneNumberId,
              waba_id: wabaId,
              access_token_encrypted: encryptedToken,
              verify_token: agentVerifyToken,
              connected: true,
              // web-51: el número visible y el nombre verificado, para no preguntarle a Meta cada vez
              ...phoneIdentityConfig(phoneDisplay !== phoneNumberId ? phoneDisplay : null, verifiedName),
            }),
            agentId,
          ]
        );
      } catch (saveErr) {
        if (isPhoneUniqueViolation(saveErr)) throw phoneAlreadyConnectedError();
        throw saveErr;
      }

      // Ensure 'whatsapp' is in channels array
      await query(
        `UPDATE agents
         SET channels = (
           SELECT jsonb_agg(DISTINCT elem ORDER BY elem)
           FROM jsonb_array_elements_text(COALESCE(channels, '[]'::jsonb) || '["whatsapp"]'::jsonb) elem
         )
         WHERE id = $1`,
        [agentId]
      );

      // web-45: reconectar limpia el aviso de canal desconectado
      void clearChannelHealth(agentId, 'whatsapp').catch(() => undefined);
      res.json({
        verifyToken: agentVerifyToken,
        webhookUrl: `${env.API_URL}/api/whatsapp/webhook`,
        phoneNumber: phoneDisplay,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /api/whatsapp/embedded-signup ────────────────────────────────────────
router.post(
  '/embedded-signup',
  requireAuth,
  orgContext,
  requireRole(...AGENT_ADMIN_ROLES),
  checkChannelAccess('whatsapp'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const fbAppId = env.FACEBOOK_APP_ID;
      const fbAppSecret = env.FACEBOOK_APP_SECRET;
      if (!fbAppId || !fbAppSecret) {
        throw new AppError(503, 'Facebook App credentials not configured on this server', 'NOT_CONFIGURED');
      }

      const { agentId, accessToken } = req.body as { agentId: string; accessToken: string };
      if (!agentId || !accessToken) {
        throw new AppError(400, 'Missing agentId or accessToken', 'VALIDATION_ERROR');
      }

      const agentCheck = await query<{ id: string }>(
        'SELECT id FROM agents WHERE id = $1 AND organization_id = $2',
        [agentId, req.org!.id]
      );
      if (!agentCheck.rows[0]) {
        throw new AppError(404, 'Agent not found', 'NOT_FOUND');
      }

      // Save encrypted token only — user must supply Phone Number ID + WABA ID via /connect
      const encryptedToken = encryptAccessToken(accessToken);
      await query(
        `UPDATE agents
         SET whatsapp_config = jsonb_set(
               jsonb_set(
                 COALESCE(whatsapp_config, '{}'::jsonb),
                 '{access_token_encrypted}', to_jsonb($1::text)
               ),
               '{connected}', 'false'::jsonb
             ),
             updated_at = NOW()
         WHERE id = $2`,
        [encryptedToken, agentId]
      );

      res.json({
        success: true,
        message: 'Access token saved. Now enter your Phone Number ID and WABA ID below to complete setup.',
      });
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /api/whatsapp/embedded-signup-complete ─────────────────────────────
// Full automated flow: discover WABA + phone, subscribe webhook, register number, connect agent
router.post(
  '/embedded-signup-complete',
  requireAuth,
  orgContext,
  requireRole(...AGENT_ADMIN_ROLES),
  checkChannelAccess('whatsapp'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { agentId, fbCode, signupSessionId, selectedWabaId: explicitWabaId, selectedPhoneId, signupEvent: rawSignupEvent } = req.body as {
        agentId: string;
        fbCode?: string;
        signupSessionId?: string;
        selectedWabaId?: string;
        selectedPhoneId?: string;
        signupEvent?: unknown;
      };

      // Optional, untrusted hint from the popup's session event. Validated below before use.
      const ID_RE = /^\d{5,30}$/;
      let hintEvent = 'none';
      let hintWabaRaw: string | undefined;
      let hintPhoneRaw: string | undefined;
      if (rawSignupEvent !== undefined && rawSignupEvent !== null) {
        const ev = rawSignupEvent as { event?: unknown; waba_id?: unknown; phone_number_id?: unknown };
        if (typeof rawSignupEvent !== 'object' || typeof ev.event !== 'string') {
          console.warn('[embedded-signup] Ignoring malformed signupEvent');
        } else {
          hintEvent = ev.event.replace(/[^A-Za-z0-9_]/g, '').slice(0, 64) || 'none';
          if (ev.event === 'FINISH' || ev.event === 'FINISH_ONLY_WABA') {
            if (typeof ev.waba_id === 'string' && ID_RE.test(ev.waba_id)) hintWabaRaw = ev.waba_id;
            if (typeof ev.phone_number_id === 'string' && ID_RE.test(ev.phone_number_id)) hintPhoneRaw = ev.phone_number_id;
          }
        }
      }

      // 2. Verify agent belongs to org
      const agentCheck = await query<{ id: string }>(
        'SELECT id FROM agents WHERE id = $1 AND organization_id = $2',
        [agentId, req.org!.id]
      );
      if (!agentCheck.rows[0]) {
        throw new AppError(404, 'Agent not found', 'NOT_FOUND');
      }

      // 3. Resolve the user's Facebook access token — either a re-selection
      //    round trip (token already exchanged in a prior call) or the
      //    first call, which must exchange the authorization code.
      let fbAccessToken: string;
      if (signupSessionId) {
        const sessionToken = await loadSignupSession(signupSessionId, { orgId: req.org!.id, agentId });
        if (!sessionToken) {
          throw new AppError(400, 'Connection session expired. Start again.', 'SIGNUP_SESSION_EXPIRED');
        }
        fbAccessToken = sessionToken;
      } else if (fbCode) {
        const fbAppId = env.FACEBOOK_APP_ID;
        const fbAppSecret = env.FACEBOOK_APP_SECRET;
        if (!fbAppId || !fbAppSecret) {
          throw new AppError(503, 'Facebook App credentials not configured on this server', 'NOT_CONFIGURED');
        }

        // Server-to-server only — never expose this call to the client.
        // The code has a 30-second TTL, so this must happen immediately.
        console.log(`[embedded-signup] Exchanging code for access token for agent ${agentId}...`);
        const tokenExchangeRes = await fetch(
          `https://graph.facebook.com/v21.0/oauth/access_token?client_id=${encodeURIComponent(fbAppId)}&client_secret=${encodeURIComponent(fbAppSecret)}&code=${encodeURIComponent(fbCode)}`
        );
        if (!tokenExchangeRes.ok) {
          const exchangeErr = await tokenExchangeRes.json().catch(() => ({}));
          console.error('[embedded-signup] Code exchange failed:', JSON.stringify(exchangeErr));
          throw new AppError(401, 'Failed to exchange authorization code. The code may have expired (30s TTL) — please try connecting again.', 'CODE_EXCHANGE_FAILED');
        }
        const tokenExchangeData = await tokenExchangeRes.json() as { access_token?: string };
        if (!tokenExchangeData.access_token) {
          console.error('[embedded-signup] No access_token in exchange response:', JSON.stringify(tokenExchangeData));
          throw new AppError(401, 'Failed to obtain access token from Facebook', 'CODE_EXCHANGE_FAILED');
        }
        fbAccessToken = tokenExchangeData.access_token;
        console.log(`[embedded-signup] Code exchanged successfully for agent ${agentId}`);
      } else {
        throw new AppError(400, 'Missing agentId and fbCode or signupSessionId', 'VALIDATION_ERROR');
      }

      // 4. Get the Platform System User token (needed for debug_token, webhook, registration)
      const { getWhatsAppToken } = await import('../services/platform-settings.service');
      const platformToken = await getWhatsAppToken();
      if (!platformToken) {
        throw new AppError(503, 'Platform WhatsApp token not configured. Contact admin.', 'NOT_CONFIGURED');
      }

      // 4. Use debug_token to discover shared WABAs from the Embedded Signup callback
      //    The user's FB token does NOT have scope for /me/whatsapp_business_accounts —
      //    Meta Embedded Signup exposes shared WABAs via granular_scopes in debug_token.
      console.log(`[embedded-signup] Using debug_token to discover shared WABAs for agent ${agentId}...`);

      const debugRes = await fetch(
        `https://graph.facebook.com/v21.0/debug_token?input_token=${encodeURIComponent(fbAccessToken)}&access_token=${encodeURIComponent(platformToken)}`
      );
      if (!debugRes.ok) {
        const debugErr = await debugRes.json().catch(() => ({}));
        console.error('[embedded-signup] debug_token failed:', JSON.stringify(debugErr));
        throw new AppError(500, 'Failed to validate Facebook token', 'DEBUG_TOKEN_FAILED');
      }

      const debugData = await debugRes.json() as {
        data?: {
          is_valid?: boolean;
          app_id?: string;
          type?: string;
          expires_at?: number;
          data_access_expires_at?: number;
          granular_scopes?: Array<{
            scope: string;
            target_ids?: string[];
          }>;
        };
      };

      if (!debugData.data?.is_valid) {
        throw new AppError(401, 'Facebook token is invalid or expired', 'INVALID_FB_TOKEN');
      }

      const tokenAppId = debugData.data.app_id;
      if (tokenAppId) {
        if (tokenAppId !== env.FACEBOOK_APP_ID) {
          throw new AppError(401, 'Facebook token was not issued for this app', 'INVALID_FB_TOKEN');
        }
      } else {
        console.warn('[embedded-signup] debug_token response has no app_id — skipping app validation');
      }

      // Extract WABA IDs from granular_scopes
      const sharedWabaIds: string[] = [];
      // WABAs that came from the user's own token. Only these may be queried with the platform token.
      const userValidatedWabaIds = new Set<string>();
      const wabaScope = debugData.data.granular_scopes?.find(
        (s) => s.scope === 'whatsapp_business_management'
      );
      if (wabaScope?.target_ids?.length) {
        sharedWabaIds.push(...wabaScope.target_ids);
      }

      if (sharedWabaIds.length === 0) {
        // Fallback: try whatsapp_business_messaging scope
        const msgScope = debugData.data.granular_scopes?.find(
          (s) => s.scope === 'whatsapp_business_messaging'
        );
        if (msgScope?.target_ids?.length) {
          sharedWabaIds.push(...msgScope.target_ids);
        }
      }
      for (const id of sharedWabaIds) userValidatedWabaIds.add(id);

      if (sharedWabaIds.length === 0) {
        // Fallback for reconnections: granular_scopes may have the scope but no target_ids
        // Try using the user's FB token to list shared WABA IDs via the Business endpoint
        console.log('[embedded-signup] No target_ids in granular_scopes, trying fallback via user token...');

        try {
          // Try getting shared WABA list using the user's token
          const sharedWabaRes = await fetch(
            `https://graph.facebook.com/v21.0/me?fields=businesses{id,name}`,
            { headers: { Authorization: `Bearer ${fbAccessToken}` } }
          );

          if (sharedWabaRes.ok) {
            const bizData = await sharedWabaRes.json() as {
              businesses?: { data?: Array<{ id: string; name: string }> };
            };

            // For each business, try to find WABA
            for (const biz of bizData.businesses?.data ?? []) {
              const wabaRes = await fetch(
                `https://graph.facebook.com/v21.0/${biz.id}/owned_whatsapp_business_accounts?fields=id`,
                { headers: { Authorization: `Bearer ${fbAccessToken}` } }
              );
              if (wabaRes.ok) {
                const wabaData = await wabaRes.json() as { data?: Array<{ id: string }> };
                for (const w of wabaData.data ?? []) {
                  sharedWabaIds.push(w.id);
                }
              }
            }
          }

          if (sharedWabaIds.length === 0) {
            console.log('[embedded-signup] Business fallback failed, trying direct WABA list with user token...');

            // Last resort: try /me/whatsapp_business_accounts with the user token
            // (might work for some permission configurations)
            const directRes = await fetch(
              `https://graph.facebook.com/v21.0/me/whatsapp_business_accounts?fields=id`,
              { headers: { Authorization: `Bearer ${fbAccessToken}` } }
            );
            if (directRes.ok) {
              const directData = await directRes.json() as { data?: Array<{ id: string }> };
              for (const w of directData.data ?? []) {
                sharedWabaIds.push(w.id);
              }
            }
          }

          // Everything found so far comes from the user's own token
          for (const id of sharedWabaIds) userValidatedWabaIds.add(id);

          if (sharedWabaIds.length === 0) {
            // Final fallback: check WABAs already known to this organization only
            console.log('[embedded-signup] All user-token fallbacks failed, trying known WABAs from database for this org...');

            const knownWaba = await query<{ waba_id: string }>(
              `SELECT DISTINCT whatsapp_config->>'waba_id' as waba_id
               FROM agents
               WHERE whatsapp_config->>'waba_id' IS NOT NULL
                 AND organization_id = $1
               LIMIT 5`,
              [req.org!.id]
            );
            for (const row of knownWaba.rows) {
              if (row.waba_id) sharedWabaIds.push(row.waba_id);
            }
          }
        } catch (fallbackErr) {
          console.error('[embedded-signup] Fallback WABA discovery failed:', (fallbackErr as Error).message);
        }

        if (sharedWabaIds.length === 0) {
          console.error('[embedded-signup] All WABA discovery methods failed. Scopes:', JSON.stringify(debugData.data.granular_scopes));
          throw new AppError(400, 'Could not find your WhatsApp Business Account. Please use Manual Setup instead.', 'NO_WABA_SHARED');
        }

        console.log(`[embedded-signup] Fallback found ${sharedWabaIds.length} WABA(s): ${sharedWabaIds.join(', ')}`);
      }

      // Validated WABA hint: only honoured when it is one of the WABAs actually shared
      let wabaHint: 'ok' | 'ignored' | 'none' = 'none';
      let selectedWabaId = explicitWabaId;
      if (!selectedWabaId && hintWabaRaw) {
        if (sharedWabaIds.includes(hintWabaRaw)) {
          selectedWabaId = hintWabaRaw;
          wabaHint = 'ok';
        } else {
          wabaHint = 'ignored';
          console.warn('[embedded-signup] Ignoring waba_id hint: not among shared WABAs');
        }
      }

      // Phone numbers already connected to other agents (any organization). Never
      // reveal which agent or organization owns them.
      async function findPhonesInUse(phoneIds: string[], excludeAgentId: string): Promise<Set<string>> {
        if (phoneIds.length === 0) return new Set<string>();
        const result = await systemQuery('channel-in-use')<{ pid: string }>(
          `SELECT whatsapp_config->>'phone_number_id' AS pid
           FROM agents
           WHERE whatsapp_config->>'phone_number_id' = ANY($1::text[])
             AND id <> $2`,
          [phoneIds, excludeAgentId]
        );
        return new Set(result.rows.map((r) => r.pid));
      }

      // If multiple WABAs found, list them (minus those fully taken) for user selection
      if (sharedWabaIds.length > 1 && !selectedWabaId) {
        type WabaPhone = { id: string; display_phone_number: string };
        const wabaOptions = await Promise.all(sharedWabaIds.slice(0, 5).map(async (wId) => {
          let wabaName: string | undefined;
          let phones: WabaPhone[] | null = null;
          const wabaTokens = tokensForWaba(wId, userValidatedWabaIds, fbAccessToken, platformToken);
          for (const token of wabaTokens) {
            try {
              const wabaInfoRes = await fetch(
                `https://graph.facebook.com/v21.0/${wId}?fields=id,name`,
                { headers: { Authorization: `Bearer ${token}` } }
              );
              if (wabaInfoRes.ok) {
                const wabaInfo = await wabaInfoRes.json() as { id: string; name?: string };
                wabaName = wabaInfo.name;
                break;
              }
            } catch {
              // try next token
            }
          }
          for (const token of wabaTokens) {
            try {
              const phonesRes = await fetch(
                `https://graph.facebook.com/v21.0/${wId}/phone_numbers?fields=id,display_phone_number`,
                { headers: { Authorization: `Bearer ${token}` } }
              );
              if (phonesRes.ok) {
                const body = await phonesRes.json() as { data?: WabaPhone[] };
                phones = body.data ?? [];
                if (phones.length > 0) break;
              }
            } catch {
              // try next token
            }
          }

          let detail: string | undefined;
          let allInUse = false;
          if (phones) {
            if (phones.length === 0) {
              detail = 'No phone numbers yet';
            } else {
              detail = phones.slice(0, 2).map((ph) => ph.display_phone_number || ph.id).join(', ');
              try {
                const inUse = await findPhonesInUse(phones.map((ph) => ph.id), agentId);
                allInUse = phones.every((ph) => inUse.has(ph.id));
              } catch (inUseErr) {
                console.warn('[embedded-signup] In-use lookup failed for a WABA:', (inUseErr as Error).message);
              }
            }
          }
          return { id: wId, name: wabaName ?? wId, detail, allInUse };
        }));

        const availableWabas = wabaOptions.filter((w) => !w.allInUse);
        if (availableWabas.length === 0) {
          throw new AppError(409, 'All WhatsApp accounts shared with this app are already connected to other agents', 'PHONE_ALREADY_CONNECTED');
        }

        if (availableWabas.length === 1) {
          selectedWabaId = availableWabas[0]!.id;
        } else {
          res.json({
            success: false,
            requiresSelection: 'waba',
            options: availableWabas.map(({ id, name, detail }) => ({ id, name, detail })),
            signupSessionId: signupSessionId || await createSignupSession(fbAccessToken, { orgId: req.org!.id, agentId }),
          });
          return;
        }
      }

      if (explicitWabaId && !sharedWabaIds.includes(explicitWabaId)) {
        throw new AppError(400, 'Selected WhatsApp account is not shared with this app', 'INVALID_SELECTION');
      }

      const wabaId = selectedWabaId || sharedWabaIds[0]!;
      console.log(`[embedded-signup] Using WABA: ${wabaId}`);

      // 5. Get phone numbers from this WABA — try the customer's own business
      //    token first (it has full access to the customer's WABA), falling
      //    back to the shared platform token.
      let phoneNumberId = '';
      let displayPhone = '';
      type PhoneDataType = { data?: Array<{ id: string; display_phone_number: string; verified_name?: string; code_verification_status?: string; status?: string }> };
      let phoneData: PhoneDataType | null = null;

      const phoneLookupTokens: Array<[string, string]> = tokensForWaba(
        wabaId,
        userValidatedWabaIds,
        fbAccessToken,
        platformToken
      ).map((token): [string, string] => [token === fbAccessToken ? 'customer token' : 'platform token', token]);

      for (const [label, token] of phoneLookupTokens) {
        try {
          const phoneRes = await fetch(
            `https://graph.facebook.com/v21.0/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,code_verification_status,status`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (!phoneRes.ok) {
            console.warn(`[embedded-signup] Phone lookup via ${label} failed: status=${phoneRes.status}`);
            continue;
          }
          const data = await phoneRes.json() as PhoneDataType;
          const phone = data.data?.[0];
          if (phone) {
            phoneData = data;
            phoneNumberId = phone.id;
            displayPhone = phone.display_phone_number;
            console.log(`[embedded-signup] Found phone via ${label}: ${phoneNumberId} (${displayPhone})`);
            break;
          }
        } catch (lookupErr) {
          console.warn(`[embedded-signup] Phone lookup via ${label} threw:`, (lookupErr as Error).message);
        }
      }

      // Validated phone hint: only honoured when it belongs to the selected WABA
      let phoneHint: 'ok' | 'ignored' | 'none' = 'none';
      let effectivePhoneId = selectedPhoneId;
      if (!effectivePhoneId && hintPhoneRaw) {
        if (phoneData?.data?.some((p) => p.id === hintPhoneRaw)) {
          effectivePhoneId = hintPhoneRaw;
          phoneHint = 'ok';
        } else {
          phoneHint = 'ignored';
          console.warn('[embedded-signup] Ignoring phone_number_id hint: not part of the selected WABA');
        }
      }
      console.log(`[embedded-signup] Session event: event=${hintEvent}, waba_hint=${wabaHint}, phone_hint=${phoneHint}`);

      // Offer only phones not already connected to other agents
      if (phoneData?.data && phoneData.data.length > 0 && !effectivePhoneId) {
        const inUse = await findPhonesInUse(phoneData.data.map((p) => p.id), agentId);
        const available = phoneData.data.filter((p) => !inUse.has(p.id));

        if (available.length === 0) {
          throw new AppError(409, 'All phone numbers in this WhatsApp account are already connected to other agents', 'PHONE_ALREADY_CONNECTED');
        }

        if (available.length === 1) {
          effectivePhoneId = available[0]!.id;
        } else {
          const phoneOptions = available.map((p) => ({
            id: p.id,
            name: p.display_phone_number || p.id,
            verifiedName: p.verified_name,
          }));

          res.json({
            success: false,
            requiresSelection: 'phone',
            options: phoneOptions,
            selectedWabaId: wabaId,
            signupSessionId: signupSessionId || await createSignupSession(fbAccessToken, { orgId: req.org!.id, agentId }),
          });
          return;
        }
      }

      // If user already selected a phone, use it
      if (effectivePhoneId) {
        const selected = phoneData?.data?.find((p) => p.id === effectivePhoneId);
        if (!selected) {
          throw new AppError(400, 'Selected WhatsApp phone number is not part of the selected account', 'INVALID_SELECTION');
        }
        phoneNumberId = selected.id;
        displayPhone = selected.display_phone_number;
      }

      if (!phoneNumberId) {
        console.error('[embedded-signup] No phone numbers found for WABA:', wabaId);
        if (hintEvent === 'FINISH_ONLY_WABA') {
          throw new AppError(400, 'Your WhatsApp Business Account was created but no phone number was added. Click "Connect with Facebook" again and add a phone number to finish.', 'PHONE_NOT_ADDED');
        }
        throw new AppError(400, 'No phone number found in the shared WhatsApp Business Account. Please complete WhatsApp Business setup first.', 'NO_PHONE_FOUND');
      }

      // Only a number still pending its verification code cannot be registered.
      // Other states (EXPIRED, VERIFIED, absent) must not block a reconnection, and a
      // number whose status is CONNECTED (already in service) is never rejected.
      const finalPhone = phoneData?.data?.find((p) => p.id === phoneNumberId);
      console.log(`[embedded-signup] Phone state: verification=${finalPhone?.code_verification_status ?? 'unknown'}, status=${finalPhone?.status ?? 'unknown'}`);
      if (finalPhone?.code_verification_status === 'NOT_VERIFIED' && finalPhone?.status !== 'CONNECTED') {
        throw new AppError(400, 'Your phone number was added but not verified yet. Click "Connect with Facebook" again and complete the verification code step.', 'PHONE_NOT_VERIFIED');
      }

      // A phone number can only feed one agent: the webhook resolves the agent by
      // phone_number_id with LIMIT 1, so a duplicate would route messages unpredictably.
      const phoneInUse = await systemQuery('channel-in-use')<{ id: string }>(
        `SELECT id FROM agents
         WHERE whatsapp_config->>'phone_number_id' = $1
           AND id <> $2
         LIMIT 1`,
        [phoneNumberId, agentId]
      );
      if (phoneInUse.rows[0]) {
        throw new AppError(409, 'This WhatsApp number is already connected to another agent', 'PHONE_ALREADY_CONNECTED');
      }

      // web-97: a WhatsApp Business app (coexistence) number must never reach /register. Checked before
      // anything is saved; for every other number the flow below is unchanged.
      await assertNotCoexistencePhone(agentId, phoneNumberId, fbAccessToken);

      // Diagnostic only: log WABA health/review status. Non-blocking — never throws.
      try {
        const healthRes = await fetch(
          `https://graph.facebook.com/v21.0/${wabaId}?fields=health_status,account_review_status`,
          { headers: { Authorization: `Bearer ${fbAccessToken}` } }
        );
        const healthData = await healthRes.json().catch(() => ({}));
        console.log(`[embedded-signup] Health status for WABA ${wabaId}:`, JSON.stringify(healthData));
      } catch (healthErr) {
        console.log(`[embedded-signup] Health status for WABA ${wabaId}:`, JSON.stringify({ error: (healthErr as Error).message }));
      }

      // Idempotency: a retry after the browser dropped the previous request (while the
      // backend finished it) must not re-subscribe the webhook nor re-register the number
      // with a fresh PIN. Only the newly exchanged customer token is refreshed, so a
      // reconnect still repairs an expired/revoked stored token.
      const currentCfg = await query<{ whatsapp_config: Record<string, unknown> | null }>(
        'SELECT whatsapp_config FROM agents WHERE id = $1',
        [agentId]
      );
      const existingCfg = currentCfg.rows[0]?.whatsapp_config ?? {};
      const existingVerifyToken = existingCfg['verify_token'];
      if (
        existingCfg['connected'] === true &&
        existingCfg['phone_number_id'] === phoneNumberId &&
        existingCfg['waba_id'] === wabaId &&
        typeof existingVerifyToken === 'string'
      ) {
        const idemExpiresAtSec = debugData.data.expires_at ?? 0;
        await query(
          `UPDATE agents
           SET whatsapp_config = whatsapp_config || $1::jsonb,
               updated_at = NOW()
           WHERE id = $2`,
          [
            JSON.stringify({
              access_token_encrypted: encryptAccessToken(fbAccessToken),
              token_expires_at: idemExpiresAtSec > 0 ? new Date(idemExpiresAtSec * 1000).toISOString() : null,
              token_type: debugData.data.type ?? null,
              token_checked_at: new Date().toISOString(),
            }),
            agentId,
          ]
        );
        if (signupSessionId) {
          void deleteSignupSession(signupSessionId);
        }
        console.log(`[embedded-signup] Agent ${agentId} already connected to ${phoneNumberId} (WABA ${wabaId}) — skipping webhook subscribe and phone register`);
        res.json({
          success: true,
          phoneNumber: displayPhone,
          phoneNumberId,
          wabaId,
          verifyToken: existingVerifyToken,
          webhookUrl: `${env.API_URL}/api/whatsapp/webhook`,
        });
        return;
      }

      // Steps 6-9 use the customer's own business token (fbAccessToken, obtained by
      // exchanging the Embedded Signup code) instead of the central platformToken.
      // Per Meta's "Onboarding business customers as a Solution Partner" guide, that
      // token already has full access to the customer's WABA, so no cross-business
      // System User assignment is needed. It is also stored (encrypted) in
      // whatsapp_config so resolveAccessToken() prefers it over the platform token.
      // Agents connected before this change have no stored token and keep using the
      // platform token via the resolveAccessToken() fallback.
      console.log(`[embedded-signup] Using customer business token for webhook subscribe and phone register (WABA ${wabaId})`);

      // 6. Subscribe the webhook to this WABA using the customer's business token
      console.log(`[embedded-signup] Subscribing webhook for WABA ${wabaId}...`);
      const subscribeRes = await fetch(
        `https://graph.facebook.com/v21.0/${wabaId}/subscribed_apps`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${fbAccessToken}`,
          },
        }
      );
      if (!subscribeRes.ok) {
        const subErr = await subscribeRes.json().catch(() => ({}));
        console.error('[embedded-signup] Webhook subscribe failed:', JSON.stringify(subErr));
        throw new AppError(500, "Failed to subscribe webhook using the customer's business token. This usually means the WABA connection itself failed or was revoked — try reconnecting via Embedded Signup.", 'WEBHOOK_SUBSCRIBE_FAILED');
      }
      console.log(`[embedded-signup] Webhook subscribed for WABA ${wabaId}`);

      // 7. Register the phone number using the customer's business token
      console.log(`[embedded-signup] Registering phone ${phoneNumberId}...`);
      const pin = String(crypto.randomInt(100000, 1000000)); // 6-digit pin from a CSPRNG
      const registerRes = await fetch(
        `https://graph.facebook.com/v21.0/${phoneNumberId}/register`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${fbAccessToken}`,
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            pin,
          }),
        }
      );
      if (!registerRes.ok) {
        const regErr = await registerRes.json().catch(() => ({}));
        const errorMsg = JSON.stringify(regErr);
        if (errorMsg.includes('already registered') || errorMsg.includes('already exists')) {
          console.log(`[embedded-signup] Phone ${phoneNumberId} already registered — continuing`);
        } else {
          // Registration is CRITICAL and blocking: without a successful register the
          // number cannot send or receive any WhatsApp messages, so we must not save
          // connected: true nor report success.
          console.error('[embedded-signup] Phone registration failed:', errorMsg);
          const metaErr = (regErr as { error?: { error_user_msg?: string; message?: string } }).error;
          const detail = metaErr?.error_user_msg || metaErr?.message;
          throw new AppError(
            502,
            `WhatsApp phone number registration failed${detail ? `: ${detail}` : '.'} Please resolve this in your Meta Business account and try connecting again.`,
            'PHONE_REGISTER_FAILED'
          );
        }
      } else {
        console.log(`[embedded-signup] Phone ${phoneNumberId} registered successfully`);
      }

      // 8. Validate the customer's business token can access this phone number
      let verifiedPhoneDisplay = displayPhone;
      let verifiedName: string | null = null;
      try {
        const info = await getPhoneNumberInfo(phoneNumberId, fbAccessToken);
        verifiedPhoneDisplay = info.display_phone_number || displayPhone;
        verifiedName = info.verified_name || null;
      } catch {
        console.warn(`[embedded-signup] Customer business token cannot access phone ${phoneNumberId} — using display number from WABA discovery`);
      }

      // 9. Save agent config — the customer's business token IS stored (encrypted),
      //    following Meta's Solution Partner onboarding pattern. resolveAccessToken()
      //    prioritizes it over the platform token.
      const encryptedToken = encryptAccessToken(fbAccessToken);
      const agentVerifyToken = crypto.randomUUID();
      // expires_at = 0 means the token does not expire
      const tokenExpiresAtSec = debugData.data.expires_at ?? 0;
      const tokenExpiresAt = tokenExpiresAtSec > 0 ? new Date(tokenExpiresAtSec * 1000).toISOString() : null;
      const tokenType = debugData.data.type ?? null;
      console.log(`[embedded-signup] Token metadata: type=${tokenType}, expires_at=${tokenExpiresAt ?? 'never'}, app_ok=${!!tokenAppId}`);
      try {
        await query(
          `UPDATE agents
           SET whatsapp_config = $1::jsonb,
               updated_at = NOW()
           WHERE id = $2`,
          [
            JSON.stringify({
              phone_number_id: phoneNumberId,
              waba_id: wabaId,
              verify_token: agentVerifyToken,
              access_token_encrypted: encryptedToken,
              connected: true,
              token_expires_at: tokenExpiresAt,
              token_type: tokenType,
              token_checked_at: new Date().toISOString(),
              ...phoneIdentityConfig(verifiedPhoneDisplay || null, verifiedName),
            }),
            agentId,
          ]
        );
      } catch (saveErr) {
        if (isPhoneUniqueViolation(saveErr)) throw phoneAlreadyConnectedError();
        throw saveErr;
      }
      console.log(`[embedded-signup] Stored encrypted customer business token for agent ${agentId}`);
      if (signupSessionId) {
        void deleteSignupSession(signupSessionId);
      }

      // 10. Ensure 'whatsapp' is in channels array
      await query(
        `UPDATE agents
         SET channels = (
           SELECT jsonb_agg(DISTINCT elem ORDER BY elem)
           FROM jsonb_array_elements_text(COALESCE(channels, '[]'::jsonb) || '["whatsapp"]'::jsonb) elem
         )
         WHERE id = $1`,
        [agentId]
      );

      console.log(`[embedded-signup] Agent ${agentId} connected to WhatsApp: ${verifiedPhoneDisplay}`);

      // web-45: reconectar limpia el aviso de canal desconectado
      void clearChannelHealth(agentId, 'whatsapp').catch(() => undefined);
      res.json({
        success: true,
        phoneNumber: verifiedPhoneDisplay,
        phoneNumberId,
        wabaId,
        verifyToken: agentVerifyToken,
        webhookUrl: `${env.API_URL}/api/whatsapp/webhook`,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * web-100: la coexistencia es de Pro y Enterprise (y del agente demo de socios). Solo frena conectar y volver
 * a pedir la importación: un agente ya conectado sigue recibiendo mensajes y ecos aunque baje de plan.
 */
async function assertCoexistencePlan(req: Request, agentId: string): Promise<void> {
  const r = await query<{ partner_demo_of: string | null }>(
    'SELECT partner_demo_of FROM agents WHERE id = $1 AND organization_id = $2',
    [agentId, req.org!.id]
  );
  if (!limitsForAgent(req.org!.plan, r.rows[0] ?? null).whatsappCoexistence) {
    throw new AppError(403, 'Connecting the WhatsApp Business app requires the Pro plan or higher', 'PLAN_LIMIT');
  }
}

// ── POST /api/whatsapp/coexistence-signup-complete ──────────────────────────
// web-94: conecta un número de la app WhatsApp Business (coexistencia) y pide las dos sincronizaciones
const coexistenceSignupSchema = z.object({
  agentId: z.string().uuid(),
  fbCode: z.string().min(1).max(2048),
  signupEvent: z.unknown().optional(),
});

router.post(
  '/coexistence-signup-complete',
  requireAuth,
  orgContext,
  requireRole(...AGENT_ADMIN_ROLES),
  checkChannelAccess('whatsapp'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = coexistenceSignupSchema.safeParse(req.body);
      if (!parsed.success) throw new AppError(400, 'Missing agentId or fbCode', 'VALIDATION_ERROR');
      const { agentId, fbCode, signupEvent } = parsed.data;
      await assertCoexistencePlan(req, agentId);
      res.json(await completeCoexistenceSignup({ orgId: req.org!.id, agentId, fbCode, signupEvent }));
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /api/whatsapp/coexistence-sync/:agentId/retry ──────────────────────
router.post(
  '/coexistence-sync/:agentId/retry',
  requireAuth,
  orgContext,
  requireRole(...AGENT_ADMIN_ROLES),
  checkChannelAccess('whatsapp'),
  validateUUID('agentId'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['agentId']);
      await assertCoexistencePlan(req, agentId);
      const result = await retryFailedCoexistenceSync(agentId, req.org!.id);
      res.json({
        retried: result.retried,
        coexistenceSync: {
          contacts: { status: result.coexistenceSync.contacts.status },
          history: { status: result.coexistenceSync.history.status },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ── PUT /api/whatsapp/coexistence-settings/:agentId ─────────────────────────
// web-96: cuántos minutos espera el agente desde el último mensaje del dueño en la app (3–60, 10 por defecto).
export const coexistenceSettingsSchema = z.object({
  humanIdleMinutes: z.number().int().min(HUMAN_IDLE_MINUTES.min).max(HUMAN_IDLE_MINUTES.max),
});

router.put(
  '/coexistence-settings/:agentId',
  requireAuth,
  orgContext,
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('agentId'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = coexistenceSettingsSchema.safeParse(req.body);
      if (!parsed.success) throw new AppError(400, 'humanIdleMinutes must be an integer between 3 and 60', 'VALIDATION_ERROR');
      const agentId = String(req.params['agentId']);
      const found = await query<{ whatsapp_config: Record<string, unknown> | null }>(
        'SELECT whatsapp_config FROM agents WHERE id = $1 AND organization_id = $2',
        [agentId, req.org!.id]
      );
      if (!found.rows[0]) throw new AppError(404, 'Agent not found', 'NOT_FOUND');
      if (!isCoexistenceConfig(found.rows[0].whatsapp_config)) {
        throw new AppError(409, 'The agent is not connected through the WhatsApp Business app', 'NOT_COEXISTENCE');
      }
      await query(
        `UPDATE agents SET whatsapp_config = whatsapp_config || jsonb_build_object('human_idle_minutes', $3::int), updated_at = NOW()
         WHERE id = $1 AND organization_id = $2`,
        [agentId, req.org!.id, parsed.data.humanIdleMinutes]
      );
      res.json({ humanIdleMinutes: parsed.data.humanIdleMinutes });
    } catch (err) {
      next(err);
    }
  }
);

// ── GET /api/whatsapp/status/:agentId ─────────────────────────────────────────
router.get(
  '/status/:agentId',
  requireAuth,
  orgContext,
  validateUUID('agentId'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['agentId']);
      const result = await query<{
        id: string;
        whatsapp_config: Record<string, unknown>;
        channels: string[];
        partner_demo_of: string | null;
      }>(
        'SELECT id, whatsapp_config, channels, partner_demo_of FROM agents WHERE id = $1 AND organization_id = $2',
        [agentId, req.org!.id]
      );

      const agent = result.rows[0];
      if (!agent) {
        throw new AppError(404, 'Agent not found', 'NOT_FOUND');
      }

      const cfg = agent.whatsapp_config ?? {};
      const connected = !!cfg['connected'];
      // web-51: lo guardado al conectar; si falta (conexiones viejas), se pregunta a Meta una vez
      const identity = connected ? await resolvePhoneIdentity(agentId, cfg) : { displayPhone: null, verifiedName: null };
      res.json({
        connected,
        displayPhone: identity.displayPhone,
        verifiedName: identity.verifiedName,
        phoneNumberId: cfg['phone_number_id'] ?? null,
        wabaId: cfg['waba_id'] ?? null,
        verifyToken: cfg['verify_token'] ?? null,
        webhookUrl: `${env.API_URL}/api/whatsapp/webhook`,
        channelEnabled: (agent.channels ?? []).includes('whatsapp'),
        connectionMode: whatsappConnectionMode(cfg),
        // web-100: según el plan (candado de la tarjeta WhatsApp Business app)
        coexistenceAvailable: limitsForAgent(req.org!.plan, agent).whatsappCoexistence,
        ...(cfg['connection_mode'] === 'coexistence'
          ? { coexistenceSync: publicCoexistenceSync(cfg), humanIdleMinutes: humanIdleMinutes(cfg) }
          : {}),
        // web-97: canal de coexistencia caído (PARTNER_REMOVED / ACCOUNT_OFFBOARDED, web-95): el motivo
        // para la tarjeta, y la tarjeta WhatsApp no ofrece el flujo normal (/register)
        ...(!connected && cfg['connection_mode'] === 'coexistence'
          ? {
              coexistenceDisconnection: {
                reason: typeof cfg['disconnection_reason'] === 'string' ? cfg['disconnection_reason'] : null,
                initiatedBy: typeof cfg['initiated_by'] === 'string' ? cfg['initiated_by'] : null,
                event: typeof cfg['disconnection_event'] === 'string' ? cfg['disconnection_event'] : null,
                at: typeof cfg['coexistence_disconnected_at'] === 'string' ? cfg['coexistence_disconnected_at'] : null,
              },
            }
          : {}),
      });
    } catch (err) {
      next(err);
    }
  }
);

// ── DELETE /api/whatsapp/disconnect/:agentId ──────────────────────────────────
router.delete(
  '/disconnect/:agentId',
  requireAuth,
  orgContext,
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('agentId'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['agentId']);
      const agentCheck = await query<{ id: string }>(
        'SELECT id FROM agents WHERE id = $1 AND organization_id = $2',
        [agentId, req.org!.id]
      );
      if (!agentCheck.rows[0]) {
        throw new AppError(404, 'Agent not found', 'NOT_FOUND');
      }

      await query(
        `UPDATE agents
         SET whatsapp_config = '{"phone_number_id":null,"waba_id":null,"access_token_encrypted":null,"verify_token":null,"connected":false}'::jsonb,
             updated_at = NOW()
         WHERE id = $1`,
        [agentId]
      );

      // web-71: desconectar a propósito no es una falla: se borra su fila de salud
      await forgetChannelHealth(agentId, 'whatsapp');

      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
