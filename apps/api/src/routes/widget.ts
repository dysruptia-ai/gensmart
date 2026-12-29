import { Router, Request, Response, NextFunction } from 'express';
import express from 'express';
import cors from 'cors';
import { query, systemQuery } from '../config/database';
import { agentOrgContext } from '../services/org-lookup.service';
import { redis } from '../config/redis';
import { AppError } from '../middleware/errorHandler';
import { pushToBuffer } from '../services/message-buffer.service';
import type { BufferItem } from '../services/message-buffer.service';
import { transcribeAudio } from '../services/whatsapp.service';
import { injectConfigVariables, limitsForAgent } from '@gensmart/shared';
import { loadAgentConfigForDeepInject } from '../services/agent-config.service';
import { recordCartResult } from '../services/add-to-cart-widget.service';
import { recordCartState } from '../services/get-cart-widget.service';
import { sanitizeWidgetMessageMetadata, sentByUserId, widgetTeamSender, type WidgetTeamSender } from '../services/widget-metadata.service';
import { clampString, decodedHead, isBase64, isUuid } from '../services/widget-input';
import { detectImageMime } from '../services/image-sniff';
import { checkContactLimit } from '../services/contact.service';
import { notifyContactLimitReached } from '../services/usage.service';
import { hashWidgetIp } from '../services/widget-ip-hash';
import { verifyTurnstileTokenStrict, WIDGET_TURNSTILE_ACTION } from '../services/turnstile.service';
import {
  SQL_FIND_WEB_SESSION,
  SQL_MARK_VERIFIED,
  verifyWidgetSession,
  type WidgetVerifyDeps,
} from '../services/widget-verify.service';
import { env } from '../config/env';
import { noStore } from '../middleware/security';
import {
  WIDGET_DEDUP_PENDING,
  WIDGET_DEDUP_TTL_SECONDS,
  WIDGET_IMAGE_UNREADABLE,
  WIDGET_IMAGE_UNREADABLE_ALSO,
  WIDGET_UNAVAILABLE_BODY,
  WIDGET_VOICE_UNREADABLE,
  widgetClientMessageKey,
  widgetConfigCacheKey,
  widgetPublicConfig,
} from '../services/widget-config';
import { replyGate, SQL_REPLY_GATE_ORG, type ReplyGateOrg } from '../services/reply-gate';

const router = Router();

// Widget routes are public (no auth) and allow cross-origin access for embeds
const widgetCors = cors({
  origin: '*',
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
});

router.use(widgetCors);

// agentId is a UUID everywhere: reject anything else before it reaches the database
router.param('agentId', (req: Request, _res: Response, next: NextFunction, value: string): void => {
  if (isUuid(value)) {
    next();
    return;
  }
  // The session liveness check has always answered 404 for ids that cannot exist
  if (req.method === 'GET' && /^\/[^/]+\/session\/[^/]+\/?$/.test(req.path)) {
    next(new AppError(404, 'Session not found', 'NOT_FOUND'));
    return;
  }
  next(new AppError(400, 'Invalid request', 'VALIDATION_ERROR'));
});

// BEGIN body parsers
// Larger body limit only for POST /:agentId/message (image/audio uploads: base64 can be ~13.3MB for 10MB
// audio). Every other widget route accepts at most 100kb.
const messageJson = express.json({ limit: '15mb' });
const smallJson = express.json({ limit: '100kb' });
router.use((req: Request, res: Response, next: NextFunction): void => {
  const isMessagePost = req.method === 'POST' && /^\/[^/]+\/message\/?$/.test(req.path);
  (isMessagePost ? messageJson : smallJson)(req, res, next);
});
// body-parser errors would otherwise reach the global handler as a 500
router.use((err: Error & { type?: string }, _req: Request, res: Response, next: NextFunction): void => {
  if (err.type === 'entity.too.large') {
    res.status(413).json({ error: { message: 'Payload too large', code: 'PAYLOAD_TOO_LARGE' } });
    return;
  }
  next(err);
});
// END body parsers

// ── Rate limiting helpers ─────────────────────────────────────────────────────

async function checkSessionRateLimit(ip: string): Promise<boolean> {
  const key = `rl:widget:session:${ip}`;
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, 3600); // 1 hour window
  return count <= 10; // max 10 sessions per IP per hour
}

async function checkMessageRateLimit(sessionId: string): Promise<boolean> {
  const key = `rl:widget:msg:${sessionId}`;
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, 86400); // 24 hour window
  return count <= 100; // max 100 messages per session per day
}

async function checkResolveRateLimit(ip: string): Promise<boolean> {
  const key = `rl:widget:resolve:${ip}`;
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, 3600); // 1 hour window
  return count <= 300; // max 300 requests per IP per hour
}

/**
 * channel_metadata.ip_hash of a new web conversation: HMAC of the same client IP the rate limiter
 * uses (getClientIp, 'trust proxy' aware), keyed with the server encryption key + a domain prefix.
 * Reserved key (services/channel-metadata-keys.ts): only written here. Absent when the IP is unknown.
 */
function ipHashMetadata(ip: string): { ip_hash?: string } {
  const h = hashWidgetIp(ip, env.ENCRYPTION_KEY);
  return h ? { ip_hash: h } : {};
}

function getClientIp(req: Request): string {
  // req.ip honours the 'trust proxy' setting (the address added by our own proxy), never the
  // first X-Forwarded-For value, which the client controls.
  return req.ip || req.socket.remoteAddress || 'unknown';
}

// ── GET /api/widget/tiendanube/resolve ────────────────────────────────────────
router.get(
  '/tiendanube/resolve',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ip = getClientIp(req);

      const allowed = await checkResolveRateLimit(ip);
      if (!allowed) {
        throw new AppError(429, 'Too many sessions created. Please try again later.', 'RATE_LIMIT');
      }

      const store = req.query['store'] as string | undefined;
      if (!store || !/^\d{1,20}$/.test(store)) {
        throw new AppError(400, 'Invalid store parameter', 'INVALID_STORE');
      }

      const result = await systemQuery('widget-store-lookup')<{ id: string }>(
        `SELECT a.id
         FROM organizations o
         JOIN agents a ON a.organization_id = o.id
         JOIN agent_tools t ON t.agent_id = a.id
         WHERE o.billing_source = 'tiendanube'
           AND o.external_subscription_id = $1
           AND a.status = 'active'
           AND a.channels ? 'web'
           AND t.type = 'mcp'
           AND t.config->>'providerId' = 'tiendanube'
           AND t.is_enabled = true
         ORDER BY a.created_at ASC
         LIMIT 1`,
        [store]
      );

      const agent = result.rows[0];
      if (!agent) {
        throw new AppError(404, 'No active agent for this store', 'NOT_FOUND');
      }

      res.json({ agentId: agent.id });
    } catch (err) {
      next(err);
    }
  }
);

// web-111: todo lo de /:agentId corre con la organización del agente (va después de /tiendanube/resolve,
// que no tiene agente)
router.use('/:agentId/:action', agentOrgContext);

// ── GET /api/widget/:agentId/config ──────────────────────────────────────────
// web-81: no-store. The config is read once per page load and Redis already caches it for 5 min; a
// browser copy would only delay a change of colors, texts or an agent switched off.
router.get(
  '/:agentId/config',
  noStore,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = req.params['agentId'];

      // Try Redis cache first
      const cacheKey = widgetConfigCacheKey(String(agentId));
      const cached = await redis.get(cacheKey);
      if (cached) {
        res.json(JSON.parse(cached));
        return;
      }

      // Fetch from DB
      const result = await query<{
        id: string;
        name: string;
        avatar_url: string | null;
        avatar_initials: string | null;
        status: string;
        channels: string[];
        web_config: Record<string, unknown>;
        plan: string;
        slug: string | null;
        org_name: string | null;
        org_language: string | null;
        is_suspended: boolean;
        partner_demo_of: string | null;
      }>(
        `SELECT a.id, a.name, a.avatar_url, a.avatar_initials, a.status, a.channels, a.web_config, a.partner_demo_of,
                o.plan, o.slug, o.name AS org_name, o.settings->>'language' AS org_language, o.is_suspended
         FROM agents a
         JOIN organizations o ON o.id = a.organization_id
         WHERE a.id = $1`,
        [agentId]
      );

      // web-62: when the chat cannot answer, the body only says `available: false` (never why). The HTTP
      // codes stay as before (widget.js shows the bubble only on 200): 404 for a missing, unpublished or
      // suspended agent, 403 when the web channel is off. Not cached, so it recovers right away.
      const agent = result.rows[0];
      if (!agent || agent.status !== 'active' || agent.is_suspended) {
        res.status(404).json(WIDGET_UNAVAILABLE_BODY);
        return;
      }

      if (!(agent.channels ?? []).includes('web')) {
        res.status(403).json(WIDGET_UNAVAILABLE_BODY);
        return;
      }

      const webCfg = agent.web_config ?? {};
      const rawWelcomeMessage = (webCfg['welcome_message'] as string) ?? 'Hello! How can I help you?';
      const { schema, values } = await loadAgentConfigForDeepInject(agentId as string);
      const resolvedWelcomeMessage = injectConfigVariables(rawWelcomeMessage, schema, values);

      const config = widgetPublicConfig(agent, webCfg, resolvedWelcomeMessage, {
        plan: agent.plan,
        slug: agent.slug,
        name: agent.org_name,
        language: agent.org_language,
      });

      // Cache for 5 minutes
      await redis.set(cacheKey, JSON.stringify(config), 'EX', 300);

      res.json(config);
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /api/widget/:agentId/session ─────────────────────────────────────────
router.post(
  '/:agentId/session',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = req.params['agentId'];
      const ip = getClientIp(req);

      // Rate limit: max 10 sessions per IP per hour
      const allowed = await checkSessionRateLimit(ip);
      if (!allowed) {
        throw new AppError(429, 'Too many sessions created. Please try again later.', 'RATE_LIMIT');
      }

      // Fetch agent
      const agentResult = await query<{
        id: string;
        organization_id: string;
        status: string;
        channels: string[];
        web_config: Record<string, unknown>;
        message_buffer_seconds: number;
      }>(
        `SELECT id, organization_id, status, channels, web_config, message_buffer_seconds
         FROM agents WHERE id = $1`,
        [agentId]
      );

      const agent = agentResult.rows[0];
      if (!agent || agent.status !== 'active') {
        throw new AppError(404, 'Agent not found or not published', 'NOT_FOUND');
      }

      if (!(agent.channels ?? []).includes('web')) {
        throw new AppError(403, 'Web widget is not enabled for this agent', 'CHANNEL_DISABLED');
      }

      // Untrusted: only strings of a sane length are stored
      const body = (req.body ?? {}) as Record<string, unknown>;
      const fingerprint =
        typeof body['fingerprint'] === 'string' && body['fingerprint'].length <= 128 ? body['fingerprint'] : null;
      const referrer = clampString(body['referrer'], 500);
      const userAgent = clampString(body['userAgent'], 200);

      // Create anonymous contact (include agent_id so contacts are properly attributed)
      const contactResult = await query<{ id: string }>(
        `INSERT INTO contacts (organization_id, agent_id, source_channel, custom_variables, created_at, updated_at)
         VALUES ($1, $2, 'web', $3::jsonb, NOW(), NOW())
         RETURNING id`,
        [
          agent.organization_id,
          agent.id,
          JSON.stringify({ fingerprint, referrer }),
        ]
      );
      const contactId = contactResult.rows[0]!.id;
      checkContactLimit(agent.organization_id, agent.id)
        .then((res) => {
          if (!res.allowed) {
            notifyContactLimitReached(agent.organization_id, res.current, res.limit, res.demoAgentId).catch((err) =>
              console.error('[contacts] Failed to notify over-limit:', err)
            );
          }
        })
        .catch((err) => console.error('[contacts] Failed to check contact limit:', err));

      // Create conversation
      const convResult = await query<{ id: string }>(
        `INSERT INTO conversations (organization_id, agent_id, contact_id, channel, status,
                                    channel_metadata, created_at, updated_at)
         VALUES ($1, $2, $3, 'web', 'active', $4::jsonb, NOW(), NOW())
         RETURNING id`,
        [
          agent.organization_id,
          agent.id,
          contactId,
          JSON.stringify({
            ip: ip.slice(0, 15),
            userAgent: userAgent ?? '',
            referrer: referrer ?? '',
            ...ipHashMetadata(ip),
          }),
        ]
      );
      const sessionId = convResult.rows[0]!.id;

      const webCfg = agent.web_config ?? {};
      const welcomeMessage = (webCfg['welcome_message'] as string) ?? 'Hello! How can I help you?';

      res.json({ sessionId, welcomeMessage });
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /api/widget/:agentId/message ─────────────────────────────────────────
router.post(
  '/:agentId/message',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['agentId'] ?? '');
      const { sessionId, message, image, imageMimeType, audio, audioMimeType, clientMessageId } = req.body as {
        sessionId: string;
        clientMessageId?: string; // web-62: UUID from the browser, so a retry is not queued twice
        message?: string;
        image?: string;        // base64-encoded image data (NO data: prefix)
        imageMimeType?: string; // 'image/jpeg', 'image/png', etc.
        audio?: string;        // base64-encoded audio data
        audioMimeType?: string; // 'audio/webm', 'audio/mp4', etc.
      };

      // Input shape checks first: nothing reaches the database before this
      const isAbsent = (v: unknown): boolean => v === undefined || v === null || v === '';
      if (!isAbsent(sessionId) && !isUuid(sessionId)) {
        throw new AppError(400, 'Invalid session', 'VALIDATION_ERROR');
      }
      if (!isAbsent(message) && typeof message !== 'string') {
        throw new AppError(400, 'Invalid message', 'VALIDATION_ERROR');
      }
      if (!isAbsent(image) && (typeof image !== 'string' || !isBase64(image))) {
        throw new AppError(400, 'Invalid image', 'VALIDATION_ERROR');
      }
      if (!isAbsent(audio) && (typeof audio !== 'string' || !isBase64(audio))) {
        throw new AppError(400, 'Invalid audio', 'VALIDATION_ERROR');
      }
      if (!isAbsent(clientMessageId) && !isUuid(clientMessageId)) {
        throw new AppError(400, 'Invalid request', 'VALIDATION_ERROR');
      }

      let resolvedSessionId = sessionId;

      const hasText = !!message?.trim();
      const hasImage = !!image;
      const hasAudio = !!audio;

      if (!hasText && !hasImage && !hasAudio) {
        throw new AppError(400, 'message, image, or audio is required', 'VALIDATION_ERROR');
      }

      // Validate image if present
      if (hasImage) {
        const validMimeTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
        if (!imageMimeType || !validMimeTypes.includes(imageMimeType)) {
          throw new AppError(400, 'Invalid image type. Supported: JPEG, PNG, WebP, GIF', 'VALIDATION_ERROR');
        }
        const estimatedBytes = (image.length * 3) / 4;
        const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
        if (estimatedBytes > MAX_IMAGE_SIZE) {
          throw new AppError(400, 'Image too large. Maximum size is 5MB.', 'VALIDATION_ERROR');
        }
        // The real content must match the declared type
        if (detectImageMime(decodedHead(image, 12)) !== imageMimeType) {
          throw new AppError(400, 'Invalid image', 'VALIDATION_ERROR');
        }
      }

      // Validate audio if present
      if (hasAudio) {
        const validAudioTypes = ['audio/webm', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/wav'];
        const baseAudioMime = (audioMimeType ?? '').split(';')[0]!.trim();
        if (!audioMimeType || !validAudioTypes.includes(baseAudioMime)) {
          throw new AppError(400, 'Invalid audio type. Supported: WebM, MP4, OGG, MP3, WAV', 'VALIDATION_ERROR');
        }

        // Validate size: 10MB max for widget
        const estimatedBytes = (audio.length * 3) / 4;
        const MAX_AUDIO_SIZE = 10 * 1024 * 1024;
        if (estimatedBytes > MAX_AUDIO_SIZE) {
          throw new AppError(400, 'Audio too large. Maximum size is 10MB.', 'VALIDATION_ERROR');
        }
      }

      // Sanitize message (basic XSS prevention)
      const sanitizedMessage = hasText ? message!.trim().slice(0, 4000) : '';

      // If no sessionId provided, create session on the fly (first message scenario)
      if (!resolvedSessionId) {
        const ip = getClientIp(req);
        const ipAllowed = await checkSessionRateLimit(ip);
        if (!ipAllowed) {
          throw new AppError(429, 'Too many sessions created. Please try again later.', 'RATE_LIMIT');
        }

        const agentCheck = await query<{
          id: string;
          organization_id: string;
          status: string;
          channels: string[];
          web_config: Record<string, unknown>;
        }>(
          `SELECT id, organization_id, status, channels, web_config FROM agents WHERE id = $1`,
          [agentId]
        );
        const ag = agentCheck.rows[0];
        if (!ag || ag.status !== 'active' || !(ag.channels ?? []).includes('web')) {
          throw new AppError(404, 'Agent not found or not published', 'NOT_FOUND');
        }

        const contactRes = await query<{ id: string }>(
          `INSERT INTO contacts (organization_id, agent_id, source_channel, custom_variables, created_at, updated_at)
           VALUES ($1, $2, 'web', '{}'::jsonb, NOW(), NOW())
           RETURNING id`,
          [ag.organization_id, ag.id]
        );
        const newContactId = contactRes.rows[0]!.id;
        checkContactLimit(ag.organization_id, ag.id)
          .then((res) => {
            if (!res.allowed) {
              notifyContactLimitReached(ag.organization_id, res.current, res.limit, res.demoAgentId).catch((err) =>
                console.error('[contacts] Failed to notify over-limit:', err)
              );
            }
          })
          .catch((err) => console.error('[contacts] Failed to check contact limit:', err));

        const convRes = await query<{ id: string }>(
          `INSERT INTO conversations (organization_id, agent_id, contact_id, channel, status,
                                      channel_metadata, created_at, updated_at)
           VALUES ($1, $2, $3, 'web', 'active', $4::jsonb, NOW(), NOW())
           RETURNING id`,
          [ag.organization_id, ag.id, newContactId, JSON.stringify(ipHashMetadata(ip))]
        );
        resolvedSessionId = convRes.rows[0]!.id;
      }

      // Rate limit per session
      const allowed = await checkMessageRateLimit(resolvedSessionId);
      if (!allowed) {
        throw new AppError(429, 'Message limit reached for this session', 'RATE_LIMIT');
      }

      // Validate session (conversation) belongs to this agent
      const convResult = await query<{
        id: string;
        agent_id: string;
        organization_id: string;
        status: string;
        contact_id: string;
      }>(
        `SELECT id, agent_id, organization_id, status, contact_id
         FROM conversations
         WHERE id = $1 AND agent_id = $2 AND channel = 'web'`,
        [resolvedSessionId, agentId]
      );

      const conv = convResult.rows[0];
      if (!conv) {
        throw new AppError(404, 'Session not found', 'SESSION_NOT_FOUND');
      }

      if (conv.status === 'closed') {
        throw new AppError(400, 'This conversation has ended', 'SESSION_CLOSED');
      }

      // web-62: the same clientMessageId within 10 minutes (per session) answers the same thing again
      // without queueing it twice. Old widgets do not send it and work as before.
      const dedupKey = clientMessageId ? widgetClientMessageKey(resolvedSessionId, clientMessageId) : null;
      if (dedupKey) {
        const claimed = await redis.set(dedupKey, WIDGET_DEDUP_PENDING, 'EX', WIDGET_DEDUP_TTL_SECONDS, 'NX');
        if (claimed !== 'OK') {
          const previous = await redis.get(dedupKey);
          // Still pending: the first request is being processed, so it was received
          res.json(
            previous && previous !== WIDGET_DEDUP_PENDING
              ? JSON.parse(previous)
              : { messageId: null, status: 'queued', conversationStatus: conv.status, sessionId: resolvedSessionId }
          );
          return;
        }
      }

      try {
        await queueWidgetMessage();
      } catch (err) {
        // Not queued: a retry with the same clientMessageId tries again
        if (dedupKey) await redis.del(dedupKey).catch(() => undefined);
        throw err;
      }

      async function queueWidgetMessage(): Promise<void> {
        // Get agent's message buffer setting + org plan for multimodal gating
        const agentResult = await query<{
          message_buffer_seconds: number;
          organization_id: string;
          llm_provider: string | null;
          inbox_paused_at: string | null;
          partner_demo_of: string | null;
        }>(
          'SELECT message_buffer_seconds, organization_id, llm_provider, inbox_paused_at, partner_demo_of FROM agents WHERE id = $1',
          [agentId]
        );
        const bufferSeconds = agentResult.rows[0]?.message_buffer_seconds ?? 5;

        const orgId = agentResult.rows[0]?.organization_id ?? conv!.organization_id;
        const orgResult = await query<ReplyGateOrg>(SQL_REPLY_GATE_ORG, [orgId]);
        // web-65: los límites del agente (el de demo de un socio tiene los de Pro)
        const widgetPlanLimits = limitsForAgent(orgResult.rows[0]?.plan, agentResult.rows[0]);

        // Push to message buffer — image, voice transcription, or text (with plan gating)
        if (hasImage && !widgetPlanLimits.imageVision) {
          // Image vision not available on this plan — send text fallback
          const fallbackText = sanitizedMessage
            ? `${sanitizedMessage}\n\n${WIDGET_IMAGE_UNREADABLE_ALSO}`
            : WIDGET_IMAGE_UNREADABLE;
          await pushToBuffer(resolvedSessionId, agentId, conv.organization_id, fallbackText, bufferSeconds);
        } else if (hasAudio && !widgetPlanLimits.voiceMessages) {
          // Voice messages not available on this plan — send text fallback
          await pushToBuffer(resolvedSessionId, agentId, conv.organization_id, WIDGET_VOICE_UNREADABLE, bufferSeconds);
        } else if (hasImage) {
          const imageItem: BufferItem = {
            type: 'image',
            content: sanitizedMessage,
            mimeType: imageMimeType!,
            data: image!,
          };
          await pushToBuffer(resolvedSessionId, agentId, conv.organization_id, imageItem, bufferSeconds);
        } else if (hasAudio) {
          // Transcribe audio with Whisper, then push as text
          try {
            const audioBuffer = Buffer.from(audio!, 'base64');
            const transcription = await transcribeAudio(audioBuffer, audioMimeType ?? 'audio/webm');

            if (transcription.trim()) {
              const voiceItem: BufferItem = {
                type: 'text',
                content: transcription.trim(),
                mimeType: 'audio/voice-transcription',
              };
              await pushToBuffer(resolvedSessionId, agentId, conv.organization_id, voiceItem, bufferSeconds);
            } else {
              await pushToBuffer(resolvedSessionId, agentId, conv.organization_id, '[Voice message — could not transcribe]', bufferSeconds);
            }
          } catch (err) {
            console.error('[widget] Audio transcription failed:', (err as Error).message);
            await pushToBuffer(resolvedSessionId, agentId, conv.organization_id, '[Voice message — transcription failed]', bufferSeconds);
          }
        } else {
          await pushToBuffer(resolvedSessionId, agentId, conv.organization_id, sanitizedMessage, bufferSeconds);
        }

        // web-62: what the visitor should see while waiting. `handoff`: a person of the team answers (taken
        // over or agent paused in the Bandeja), so no typing dots and no notice. `deferred`: the AI will
        // not answer now (suspended or message limit: replyGate, the same rule as the worker, which saves
        // the message in the Bandeja), so "We got your message". Neither says why.
        const handoff = conv!.status === 'human_takeover' || !!agentResult.rows[0]?.inbox_paused_at;
        const deferred = handoff
          ? false
          : (await replyGate(orgId, orgResult.rows[0], agentResult.rows[0]?.llm_provider, undefined, {
              agentId: agentResult.rows[0]?.partner_demo_of ? agentId : null,
            })).kind !== 'ok';

        const response = {
          messageId: null,
          status: 'queued',
          conversationStatus: conv!.status,
          sessionId: resolvedSessionId,
          ...(handoff ? { handoff: true } : {}),
          ...(deferred ? { deferred: true } : {}),
        };
        if (dedupKey) await redis.set(dedupKey, JSON.stringify(response), 'EX', WIDGET_DEDUP_TTL_SECONDS);
        res.json(response);
      }
    } catch (err) {
      next(err);
    }
  }
);

// ── GET /api/widget/:agentId/session/:sessionId ───────────────────────────────
// Session liveness check for clients resuming a stored sessionId. Unlike
// /messages (which returns 200 [] for unknown sessions by design), this returns
// 404 when the conversation doesn't exist or is closed.
router.get(
  '/:agentId/session/:sessionId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['agentId'] ?? '');
      const sessionId = String(req.params['sessionId'] ?? '');

      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidRe.test(agentId) || !uuidRe.test(sessionId)) {
        throw new AppError(404, 'Session not found', 'NOT_FOUND');
      }

      const result = await query<{ status: string; verified: boolean }>(SQL_FIND_WEB_SESSION, [sessionId, agentId]);
      const conv = result.rows[0];
      if (!conv || conv.status === 'closed') {
        throw new AppError(404, 'Session not found', 'NOT_FOUND');
      }

      // verified tells the widget whether a resumed session still needs Turnstile (the date is not exposed)
      res.json({ valid: true, verified: conv.verified === true });
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /api/widget/:agentId/session/:sessionId/verify ───────────────────────
// Cloudflare Turnstile once per web session. Body: { token } (≤ 2048 chars). The chat never depends on
// it (fail-open); Dropi web orders do (fail-closed, services/dropi-sales/service.ts confirmOrder).
// Answers { verified } with 200 (a failed check is not an error for the widget), 404 for any session
// that is not an open web conversation of this agent, 429 over the rate limits.
const widgetVerifyDeps: WidgetVerifyDeps = {
  hit: async (key, max, windowSeconds) => {
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, windowSeconds);
    return count <= max;
  },
  findSession: async (sessionId, agentId) => {
    const r = await query<{ status: string; verified: boolean }>(SQL_FIND_WEB_SESSION, [sessionId, agentId]);
    return r.rows[0] ?? null;
  },
  markVerified: async (sessionId, agentId) => {
    const r = await query(SQL_MARK_VERIFIED, [sessionId, agentId]);
    return r.rowCount ?? 0;
  },
  verifyToken: (token, ip) => verifyTurnstileTokenStrict(token, ip, { expectedAction: WIDGET_TURNSTILE_ACTION }),
};

router.post(
  '/:agentId/session/:sessionId/verify',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const outcome = await verifyWidgetSession(
        {
          agentId: String(req.params['agentId'] ?? ''),
          sessionId: String(req.params['sessionId'] ?? ''),
          token: body['token'],
          ip: getClientIp(req),
        },
        widgetVerifyDeps
      );
      if (outcome.kind === 'invalid') throw new AppError(400, 'Invalid request', 'VALIDATION_ERROR');
      if (outcome.kind === 'rate_limited') {
        throw new AppError(429, 'Too many requests. Please try again later.', 'RATE_LIMIT');
      }
      if (outcome.kind === 'not_found') throw new AppError(404, 'Session not found', 'NOT_FOUND');
      res.json({ verified: outcome.verified });
    } catch (err) {
      next(err);
    }
  }
);

// ── GET /api/widget/:agentId/messages ─────────────────────────────────────────
// Long-poll endpoint: returns messages after a given timestamp
// Waits up to 30s if no messages available
router.get(
  '/:agentId/messages',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = req.params['agentId'];
      const rawSessionId = req.query['sessionId'];
      const rawAfter = req.query['after'];

      if (rawSessionId === undefined || rawSessionId === '') {
        throw new AppError(400, 'sessionId is required', 'VALIDATION_ERROR');
      }
      // Query values can arrive as arrays or objects (?a[]=1, ?a[b]=1): only a UUID string is accepted
      if (typeof rawSessionId !== 'string' || !isUuid(rawSessionId)) {
        throw new AppError(400, 'Invalid session', 'VALIDATION_ERROR');
      }
      if (rawAfter !== undefined && (typeof rawAfter !== 'string' || Number.isNaN(Date.parse(rawAfter)))) {
        throw new AppError(400, 'Invalid request', 'VALIDATION_ERROR');
      }
      const sessionId = rawSessionId;
      const afterParam = rawAfter as string | undefined;

      // web-81: unknown session (or one of another agent) → 404, like the other session routes
      const convResult = await query<{ id: string; agent_id: string }>(
        'SELECT id, agent_id FROM conversations WHERE id = $1 AND agent_id = $2 AND channel = $3',
        [sessionId, agentId, 'web']
      );

      if (!convResult.rows[0]) {
        throw new AppError(404, 'Session not found', 'NOT_FOUND');
      }

      const after = afterParam ? new Date(afterParam) : new Date(0);
      const POLL_INTERVAL_MS = 1500;
      const MAX_WAIT_MS = 28000; // 28s — give buffer before server timeout

      const startTime = Date.now();

      const fetchMessages = async () => {
        const result = await query<{
          id: string;
          role: string;
          content: string;
          created_at: string;
          metadata: Record<string, unknown> | null;
        }>(
          `SELECT id, role, content, created_at, metadata
           FROM messages
           WHERE conversation_id = $1
             AND role IN ('assistant', 'human')
             AND created_at > $2
           ORDER BY created_at ASC
           LIMIT 20`,
          [sessionId, after.toISOString()]
        );
        return result.rows;
      };

      // Long poll loop
      while (true) {
        const messages = await fetchMessages();
        if (messages.length > 0) {
          // web-77: los mensajes del equipo llevan el nombre de pila e iniciales de quien escribe (nunca el
          // correo ni el id): el widget los muestra como «Genner · Equipo».
          const senderIds = [...new Set(messages.filter((m) => m.role === 'human').map((m) => sentByUserId(m.metadata)).filter((id): id is string => !!id && isUuid(id)))];
          const senders = new Map<string, WidgetTeamSender>();
          if (senderIds.length > 0) {
            // Por su id: quien escribió puede ya no estar en la organización
            const users = await systemQuery('message-author')<{ id: string; name: string | null; email: string | null }>(
              'SELECT id, name, email FROM users WHERE id = ANY($1::uuid[])',
              [senderIds]
            );
            for (const u of users.rows) senders.set(u.id, widgetTeamSender(u.name, u.email));
          }
          res.json({
            messages: messages.map((row) => ({
              id: row.id,
              role: row.role,
              content: row.content,
              created_at: row.created_at,
              metadata: sanitizeWidgetMessageMetadata(row.metadata),
              ...(row.role === 'human'
                ? { team: senders.get(sentByUserId(row.metadata) ?? '') ?? { name: null, initials: '' } }
                : {}),
            })),
          });
          return;
        }

        const elapsed = Date.now() - startTime;
        if (elapsed >= MAX_WAIT_MS) {
          res.json({ messages: [] });
          return;
        }

        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      }
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /api/widget/:agentId/cart-result ─────────────────────────────────────
// El widget (NubeSDK) reporta si pudo ejecutar cart:add para una cart_action emitida por la tool
// add_to_cart_widget o remove_from_cart_widget (la acción la conoce el backend por el request_id pendiente).
// Body: { sessionId, request_id, success, reason?: 'fail'|'timeout'|'not_in_cart', item?: {name, quantity, variant_values} }
router.post(
  '/:agentId/cart-result',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = req.params['agentId'] as string;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const sessionId = body['sessionId'];
      const requestId = body['request_id'];
      const success = body['success'];

      if (typeof sessionId !== 'string' || typeof requestId !== 'string' || typeof success !== 'boolean') {
        throw new AppError(400, 'sessionId, request_id and success are required', 'VALIDATION_ERROR');
      }

      const outcome = await recordCartResult({
        agentId,
        sessionId,
        requestId,
        success,
        reason: body['reason'],
        item: body['item'],
      });
      if (outcome === 'unknown_request') {
        throw new AppError(404, 'Unknown or expired cart request', 'NOT_FOUND');
      }

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /api/widget/:agentId/cart-state ──────────────────────────────────────
// El widget reporta el contenido real del carrito (nube.getState().cart) para una cart_query emitida por la
// tool get_cart_widget. Es lectura: no reusa /cart-result porque devuelve la lista completa, no un solo ítem.
// Body: { sessionId, request_id, items: [{product_id, variant_id, quantity, name?, variant_values?}], subtotal?, total? }
router.post(
  '/:agentId/cart-state',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = req.params['agentId'] as string;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const sessionId = body['sessionId'];
      const requestId = body['request_id'];

      if (typeof sessionId !== 'string' || typeof requestId !== 'string' || !Array.isArray(body['items'])) {
        throw new AppError(400, 'sessionId, request_id and items[] are required', 'VALIDATION_ERROR');
      }

      const outcome = await recordCartState({
        agentId,
        sessionId,
        requestId,
        items: body['items'],
        subtotal: body['subtotal'],
        total: body['total'],
      });
      if (outcome === 'unknown_request') {
        throw new AppError(404, 'Unknown or expired cart query', 'NOT_FOUND');
      }

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
