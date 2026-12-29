import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import http from 'http';
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

import express from 'express';
import { redactUrlForLog } from './utils/log-redact';
import { parseTrustProxyHops } from './utils/trust-proxy';
import { computeAllowedOrigins } from './utils/cors-origins';
import { securityHeaders, credentialedCors } from './middleware/security';
import compression from 'compression';
import morgan from 'morgan';
import { payoutKeyring } from './services/partner-payout-crypto';
import { partnerDocStorage } from './services/partner-docs-storage';
import cookieParser from 'cookie-parser';
import { env } from './config/env';
import router from './routes/index';
import { stripeWebhookHandler } from './routes/stripe-webhook';
import { errorHandler } from './middleware/errorHandler';
import { initWebSocket } from './config/websocket';
import { createNotification } from './services/notification.service';
import { subscriptionPausedText } from './services/notification-texts';
import { withSystemContext } from './config/rls-context';
import { requestOrigin } from './middleware/rlsContext';
import { withOrgOf } from './services/org-lookup.service';
import { startMessageWorker } from './workers/message.worker';
import { warnIfFakeSendInProduction } from './services/whatsapp.service';
import { startRagWorker } from './workers/rag.worker';
import { startScrapingWorker } from './workers/scraping.worker';
import { startScoringWorker } from './workers/scoring.worker';
import { startReminderWorker } from './workers/reminder.worker';
import { startExportWorker } from './workers/export.worker';
import { startNewsletterWorker } from './workers/newsletter.worker';
import { startMcpWebhookWorker } from './workers/mcp-webhook.worker';
import { startCoexistenceSyncWorker } from './workers/coexistence-sync.worker';
import { startHumanIdleWorker } from './workers/human-idle.worker';
import { startFollowupWorker } from './workers/followup.worker';
import { startAppointmentReminderWorker } from './workers/appointment-reminder.worker';
import { mcpWebhookQueue } from './config/queues';
import {
  verifyMcpSignature,
  getWebhookSecretForAgent,
  recordDelivery,
} from './services/mcp-webhook.service';

const app = express();

// Behind nginx (1 hop in production) req.ip is the real client address taken from X-Forwarded-For
app.set('trust proxy', parseTrustProxyHops(process.env['TRUST_PROXY_HOPS'], env.NODE_ENV === 'production'));

// web-111: de qué ruta viene cada consulta (para el aviso de consultas sin contexto)
app.use(requestOrigin);

// Security middleware
// web-81: HSTS 365 days with includeSubDomains (helmet's default is 180 days)
app.use(securityHeaders());
// Always allow both www and non-www variants
const corsOrigins = computeAllowedOrigins(env.FRONTEND_URL);

// web-81: unknown origins get no CORS headers at all (no Access-Control-Allow-Credentials either)
const restrictedCors = credentialedCors(corsOrigins);
// /api/widget is public and embeddable from any origin; widget.ts applies its
// own cors(origin: '*'). The restricted cors must not answer its preflights.
app.use((req, res, next) => {
  if (req.path.startsWith('/api/widget/')) {
    next();
    return;
  }
  restrictedCors(req, res, next);
});

// Parsing middleware
app.use(compression());
// Access log. In production the URL and the referrer are logged without their query string and with
// credential-like path segments redacted (widget session ids, org-access tokens, webhook verify tokens).
morgan.token('safe-url', (req) => redactUrlForLog((req as { originalUrl?: string; url?: string }).originalUrl ?? req.url ?? ''));
morgan.token('safe-referrer', (req) => redactUrlForLog(String(req.headers['referer'] ?? req.headers['referrer'] ?? '')) || '-');
const COMBINED_REDACTED =
  ':remote-addr - :remote-user [:date[clf]] ":method :safe-url HTTP/:http-version" :status :res[content-length] ":safe-referrer" ":user-agent"';
app.use(morgan(env.NODE_ENV === 'production' ? COMBINED_REDACTED : 'dev'));

// WhatsApp webhook — raw body required for HMAC-SHA256 signature verification
// Must be registered BEFORE express.json() so Meta's raw payload is preserved.
app.use('/api/whatsapp/webhook', express.raw({ type: 'application/json' }));
// Messenger webhook — same Meta app secret, same raw-body requirement
app.use('/api/messenger/webhook', express.raw({ type: 'application/json' }));
// Instagram webhook — same Meta app secret, same raw-body requirement
app.use('/api/instagram/webhook', express.raw({ type: 'application/json' }));

// Email webhook (Resend/Svix) — signature is computed over the raw body
app.use('/api/email/webhook', express.raw({ type: 'application/json' }));

// Stripe webhook — registered BEFORE express.json() so the stream is consumed
// as a raw Buffer by express.raw(). The handler is inline (not via a router)
// to guarantee no other middleware intercepts the body first.
app.post('/api/billing/webhook', express.raw({ type: 'application/json' }), stripeWebhookHandler);

// ─── MCP Webhook Endpoint ────────────────────────────────────────────────────
// Inbound side of the Mastershop MCP integration. Receives signed events from
// the MCP when orders change state in Mastershop and notifies the customer
// through the conversation's channel.
//
// Contract: docs/INTEGRATION.md §6 (5 supported events), §7 (CanonicalOrder
// payload shape), §8 (HMAC-SHA256 signing algorithm).
//
// 4-step flow (handler owns 1-3, worker owns 4):
//   1. Validate HMAC — verifyMcpSignature() over the RAW body bytes against
//      the per-agent secret resolved from agent_tools.config (the same secret
//      GenSmart auto-injects as the outbound X-Webhook-Secret header on tool
//      calls — symmetric, see services/mcp-webhook.service.ts).
//   2. Dedup — recordDelivery() does INSERT ON CONFLICT DO NOTHING on the
//      mcp_deliveries table, keyed by X-Delivery-ID. Defense-in-depth on top
//      of the MCP's own upstream dedup (INTEGRATION.md §10.3).
//   3. Enqueue — push the validated payload into mcpWebhookQueue and return
//      200 within ~50ms, well under the MCP's 5s SLO (INTEGRATION.md §9.2).
//   4. Worker processes — see workers/mcp-webhook.worker.ts: looks up the
//      conversation, formats the message, pushes it via WhatsApp/Web channel.
//
// Registered inline BEFORE express.json() so express.raw() preserves the body
// bytes for signature verification. Same pattern as the Stripe webhook above.
const KNOWN_MCP_SOURCES = new Set(['mastershop-mcp', 'venndelo-mcp']);

const VALID_MCP_EVENTS = new Set([
  'order.created',
  'order.status_changed',
  'order.guide_generated',
  'order.delivered',
  'order.incident',
]);

app.post('/api/webhooks/mcp', express.raw({ type: 'application/json' }), async (req, res): Promise<void> => {
  const t0 = Date.now();
  try {
    const rawBody = req.body as Buffer;
    const signature = req.headers['x-mcp-signature'] as string | undefined;
    const event = req.headers['x-event'] as string | undefined;
    const deliveryId = req.headers['x-delivery-id'] as string | undefined;
    const agentId = req.headers['x-agent-id'] as string | undefined;
    const source = req.headers['x-mcp-source'] as string | undefined;

    if (!signature || !event || !deliveryId || !agentId) {
      res.status(400).json({ error: 'Missing required headers' });
      return;
    }

    if (source && !KNOWN_MCP_SOURCES.has(source)) {
      // Don't reject — keep room for additional MCP providers in the future,
      // but log so unexpected sources are visible.
      console.warn(`[mcp-webhook] Unknown source: ${source}`);
    }

    if (!VALID_MCP_EVENTS.has(event)) {
      res.status(400).json({ error: `Unknown event: ${event}` });
      return;
    }

    const secret = await withSystemContext('webhook-lookup', () => getWebhookSecretForAgent(agentId));
    if (!secret) {
      // Mask: don't reveal "no secret configured" — same response as a bad
      // signature so an attacker can't enumerate agents.
      console.warn(`[mcp-webhook] No webhook secret for agent ${agentId}`);
      res.status(401).json({ error: 'invalid_signature' });
      return;
    }

    if (!verifyMcpSignature(rawBody, signature, secret)) {
      console.warn(
        `[mcp-webhook] Invalid signature agent=${agentId} delivery=${deliveryId}`
      );
      res.status(401).json({ error: 'invalid_signature' });
      return;
    }

    // Defense-in-depth dedup. The MCP also dedups upstream by delivery_key
    // (see INTEGRATION.md §10.3) but we record every delivery_id we accept.
    const isNew = await withOrgOf('agent', agentId, () => recordDelivery(deliveryId, agentId, event));
    if (!isNew) {
      console.log(
        `[mcp-webhook] Duplicate delivery=${deliveryId} agent=${agentId}, acking`
      );
      res.json({ received: true, status: 'duplicate' });
      return;
    }

    let payload: { event: string; delivered_at: string; data: { order: unknown } };
    try {
      payload = JSON.parse(rawBody.toString('utf-8'));
    } catch (err) {
      console.error('[mcp-webhook] Failed to parse payload:', (err as Error).message);
      res.status(400).json({ error: 'invalid_json' });
      return;
    }

    await mcpWebhookQueue.add('process-mcp-event', {
      agentId,
      event,
      deliveryId,
      payload,
    });

    const t1 = Date.now();
    console.log(
      `[mcp-webhook] ACK ${t1 - t0}ms agent=${agentId} event=${event} delivery=${deliveryId}`
    );

    res.json({ received: true });
  } catch (err) {
    console.error('[mcp-webhook] Unexpected error:', (err as Error).message);
    res.status(500).json({ error: 'internal_error' });
  }
});

// The widget router sets its own body limits per route (100kb, 15mb only for POST /message), so the
// global parser must not consume those bodies first.
const globalJson = express.json({ limit: '10mb' });
app.use((req, res, next) => {
  if (req.path.startsWith('/api/widget/')) {
    next();
    return;
  }
  globalJson(req, res, next);
});
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Static files — only uploaded avatars are public. knowledge/ and exports/ are never served over HTTP
// (exports go through the authenticated /account/export/:id/download route).
const uploadsDir = path.join(process.cwd(), 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
const AVATAR_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
app.use(
  '/uploads/avatars',
  (req, res, next) => {
    let requestedPath = req.path;
    try {
      requestedPath = decodeURIComponent(req.path);
    } catch {
      // keep the raw path: it will not match an allowed extension unless it really is one
    }
    const isReadMethod = req.method === 'GET' || req.method === 'HEAD';
    if (!isReadMethod || !AVATAR_EXTENSIONS.has(path.extname(requestedPath).toLowerCase())) {
      res.status(404).json({ error: { message: 'Not found', code: 'NOT_FOUND' } });
      return;
    }
    next();
  },
  express.static(path.join(uploadsDir, 'avatars'), {
    dotfiles: 'deny',
    index: false,
    redirect: false,
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      // Helmet's global Cross-Origin-Resource-Policy: same-origin would block <img>
      // loads of agent avatars from the web app and embedded widgets on other origins;
      // relax it for this route only.
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    },
  })
);

// Routes
app.use('/api', router);

// 404
app.use((_req, res) => {
  res.status(404).json({ error: { message: 'Not found', code: 'NOT_FOUND' } });
});

// Error handler
app.use(errorHandler);

// Create HTTP server (needed for Socket.IO)
const httpServer = http.createServer(app);

// Initialize WebSocket
initWebSocket(httpServer);

// web-48: WHATSAPP_FAKE_SEND nunca aplica en producción
warnIfFakeSendInProduction();

// Start BullMQ workers
startMessageWorker();
startRagWorker();
startScrapingWorker();
startScoringWorker();
startReminderWorker();
startExportWorker();
startMcpWebhookWorker();
startNewsletterWorker();
startCoexistenceSyncWorker();
startHumanIdleWorker();
startFollowupWorker();
startAppointmentReminderWorker();

// Trial expiration check — runs every hour. Suspends the org (is_suspended = true) instead of
// downgrading its plan: there is no free tier to fall back to, and `plan`/`subscription_status` are
// left untouched so reactivation restores exactly what the org was paying for.
import { query as dbQuery } from './config/database';
import { emitToFamily, syncSubAccountsFromParent } from './services/billing-family.service';
import { releaseDueSnoozes } from './services/conversation-events.service';
import { assignPendingAll } from './services/inbox-assignment.service';
import { sendDueWaitAlerts } from './services/inbox-wait-alert.service';
import { moveExpiredPartnerTrials } from './services/partner-plan.service';
async function expireTrials(): Promise<void> {
  await withSystemContext('cron-expire-trials', runExpireTrials);
}

async function runExpireTrials(): Promise<void> {
  try {
    // web-65: si el dueño es socio aprobado, la prueba vencida pasa al plan interno `partner` (activo,
    // sin cobro) en lugar de suspenderse. Va antes de suspender las demás.
    await moveExpiredPartnerTrials();

    const result = await dbQuery<{ id: string; name: string }>(
      `UPDATE organizations
       SET is_suspended = true, trial_ends_at = NULL, updated_at = NOW()
       WHERE trial_ends_at IS NOT NULL AND trial_ends_at < NOW() AND is_suspended = false
         AND NOT (stripe_subscription_id IS NOT NULL AND subscription_status IN ('active', 'trialing'))
         -- web-60: una subcuenta no tiene prueba propia; sigue a la madre
         AND NOT EXISTS (SELECT 1 FROM sub_accounts sa WHERE sa.child_organization_id = organizations.id)
       RETURNING id, name`
    );
    if (result.rows.length > 0) {
      // Ids only: organization names are not logged.
      console.log(`[trial-cron] Suspended ${result.rows.length} orgs with expired trials:`,
        result.rows.map(r => r.id).join(', '));
      for (const org of result.rows) {
        // web-60: sus subcuentas quedan suspendidas con ella y su web lo nota
        try {
          const childIds = await syncSubAccountsFromParent(org.id);
          await emitToFamily(org.id, 'org:suspended', { reason: 'trial_expired' }, childIds);
        } catch (err) {
          console.error(`[trial-cron] Failed to sync sub-accounts of org ${org.id}:`, err);
        }
        try {
          await createNotification({
            organizationId: org.id,
            type: 'org_suspended',
            ...subscriptionPausedText('en', 'trial_expired'),
            localized: (lang) => subscriptionPausedText(lang, 'trial_expired'),
            data: { reason: 'trial_expired' },
            sendEmail: true,
          });
        } catch (err) {
          console.error(`[trial-cron] Failed to notify org ${org.id}:`, err);
        }
      }
    }
  } catch (err) {
    console.error('[trial-cron] Error checking expired trials:', err);
  }
}

setInterval(() => {
  void expireTrials();
}, 60 * 60 * 1000);

// Bandeja (web-42): every minute, snoozed conversations whose time has come go back to the inbox
// (follow_up_at, `unsnoozed` event, conversation:update and an in-app notification to whoever snoozed it).
let snoozeRunning = false;
setInterval(() => {
  if (snoozeRunning) return;
  snoozeRunning = true;
  // Barren todas las organizaciones
  void withSystemContext('cron-inbox', () => releaseDueSnoozes()
    .then((n) => {
      if (n > 0) console.log(`[snooze-cron] ${n} conversation(s) back from snooze`);
    })
    .catch((err: unknown) => console.error('[snooze-cron] Error:', (err as Error).message))
    // web-45: the automatic assignment of what is still waiting, and the response goal email
    .then(() => assignPendingAll())
    .then((n) => {
      if (n && n > 0) console.log(`[assign-cron] ${n} conversation(s) assigned`);
    })
    .catch((err: unknown) => console.error('[assign-cron] Error:', (err as Error).message))
    .then(() => sendDueWaitAlerts())
    .then((n) => {
      if (n && n > 0) console.log(`[wait-alert-cron] ${n} alert(s) sent`);
    })
    .catch((err: unknown) => console.error('[wait-alert-cron] Error:', (err as Error).message))
    .finally(() => {
      snoozeRunning = false;
    }));
}, 60 * 1000);

// Entrenamiento (web-54): every hour, the daily analysis of help requests for the agents that are due
// (Starter+, new requests, last run over 24 h ago). Platform OpenAI key; never charges plan messages.
let trainingRunning = false;
setInterval(() => {
  if (trainingRunning) return;
  trainingRunning = true;
  import('./services/training.service')
    .then(({ runTrainingRound }) => withSystemContext('cron-training', () => runTrainingRound()))
    .then((n) => {
      if (n > 0) console.log(`[training-cron] ${n} agent(s) analyzed`);
    })
    .catch((err: unknown) => console.error('[training-cron] Error:', (err as Error).message))
    .finally(() => {
      trainingRunning = false;
    });
}, 60 * 60 * 1000);

// Start server
httpServer.listen(env.PORT, () => {
  console.log(`GenSmart API running on port ${env.PORT}`);
  // web-86: la app arranca sin la llave ni el bucket de socios; lo deja dicho (sin valores) para el despliegue
  if (!payoutKeyring()) console.warn('[partners] PARTNER_PAYOUT_ENCRYPTION_KEY not usable: partner payout methods show "Not available"');
  if (!partnerDocStorage()) console.warn('[partners] PARTNER_DOCS_* not configured: partner tax documents show "Not available"');
  console.log(`WebSocket server ready`);
  console.log(`Workers started: message, rag, scraping, scoring, reminder, export, mcp-webhook, coexistence-sync`);
});

export default app;
