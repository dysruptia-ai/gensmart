
import {
  DEFAULT_PROACTIVE_TIMEZONE,
  cancelAgentFollowups,
  getAdminPresets,
  getCadenceForAgent,
  isProactiveFollowupsEnabled,
  rescheduleFollowups,
  proactiveMetrics,
  simulateFollowup,
} from '../services/proactive-followup.service';
import { suggestObjective } from '../services/proactive-objective.service';
import { getOrgTimezone } from '../services/conversation-events.service';
import { normalizeProactiveConfig, proactiveConfigSchema, validateCadence } from '@gensmart/shared';
import { clampWebConfigToPlan } from '../services/plan-web-config';
import { Router, Request, Response, NextFunction } from 'express';
import type { ChatMessage, ToolCall } from '../services/llm.service';
import {
  buildSystemParts,
  joinSystemParts,
  buildTurnContext,
  sortToolDefinitions,
  fitMessagesToBudget,
  pruneCatalogResult,
} from '../services/prompt-assembly.service';
import { reportLlmProviderFailure } from '../services/llm-provider-alert.service';
import {
  runToolLoop,
  emptyUsage,
  addUsage,
  buildHistory,
  buildBusinessAppNoteBlock,
  buildCapturedValuesBlock,
  MAX_TOOL_ITERATIONS,
  type TraceIteration,
} from '../services/tool-loop.service';
import { z } from 'zod';
import multer from 'multer';
import path from 'path';
import { detectImageMime } from '../services/image-sniff';
import { unlinkInside } from '../services/upload-paths';
import { readKnowledgeText } from '../services/knowledge-text';
import { assertSafeUrl } from '../services/safe-url';
import fs from 'fs';
import { requireAuth } from '../middleware/auth';
import { orgContext } from '../middleware/orgContext';
import { requireActiveSubscription } from '../middleware/suspension';
import { validate } from '../middleware/validate';
import { validateUUID } from '../middleware/validateUUID';
import { checkAgentLimit, checkKnowledgeLimit } from '../middleware/planLimits';
import { resolveDemoCreation } from '../services/partner-demo.service';
import * as agentService from '../services/agent.service';
import { serverUrlMatchesProfile } from '../services/mcp-provider-url';
import * as mcpOAuth from '../services/mcp-oauth.service';
import { rateLimiter } from '../middleware/rateLimiter';
import type { StoredOAuth } from '../services/mcp-oauth.core';
import {
  buildDropiSalesContext,
  dropiSummaryFallback,
  dropiSalesToolDefinitions,
  executeDropiSalesTool,
  isDropiSalesToolName,
  markDropiSummaryDelivered,
  mcpToolExposure,
  requiresSelectedTools,
  type DropiSalesBinding,
} from '../services/dropi-sales/tools';
import { env } from '../config/env';
import { agentCreateSchema, agentUpdateSchema, injectConfigVariablesDeep, PREVIEW_CONTACT_PHONE, limitsForAgent, resolveAgentLlmModel, type PlanLimitValues } from '@gensmart/shared';
import type { ChatParams, ChatResponse } from '../services/llm.service';
import { ragQueue, scrapingQueue } from '../config/queues';
import { query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { getIO } from '../config/websocket';
import { connectAndListTools, executeMCPTool, sanitizeName } from '../services/mcp-client.service';
import type { MCPToolInfo } from '../services/mcp-client.service';
import {
  encryptHeaders,
  decryptHeaders,
  generateWebhookSecret,
  MCP_HEADER_PRESERVE_PLACEHOLDER,
  type EncryptedHeader,
} from '../services/mcp-headers.service';
import * as mcpProviders from '../services/mcp-providers.service';
import { createConnectSession } from '../services/tiendanube-connect-session.service';
import { encrypt } from '../config/encryption';
import {
  buildEmailNotificationToolDef,
  type EmailNotificationToolConfig,
} from '../services/send-email-notification.service';
import { redis } from '../config/redis';
import { widgetConfigCacheKey } from '../services/widget-config';
import { stripAndExtractToolCallArtifacts } from '../utils/text';
import { mentionsShippingCost, correctShippingHallucination, isEmptyShippingZonesResult } from '../services/shipping-guard.service';
import { randomUUID } from 'crypto';
import { requireRole } from '../middleware/requireRole';
import { AGENT_ADMIN_ROLES } from '../services/access-rules';
import { seedDemoKnowledge } from '../services/partner-panel.service';

const router = Router();

router.use(requireAuth, orgContext, requireActiveSubscription());

/**
 * web-65: límites que aplican a este agente (`limitsForAgent`): los del plan de la organización o, si es
 * el agente de demo de un socio, los de Pro. Un agente de otra organización da los del plan.
 */
async function agentLimits(req: Request, agentId: string): Promise<PlanLimitValues> {
  const r = await query<{ partner_demo_of: string | null }>(
    'SELECT partner_demo_of FROM agents WHERE id = $1 AND organization_id = $2',
    [agentId, req.org!.id]
  );
  return limitsForAgent(req.org!.plan, r.rows[0] ?? null);
}

/** web-50b/web-80: el modelo tiene que estar en el plan (guardar y el chat de prueba); la lista es la misma con clave propia. */
function assertModelAllowed(limits: PlanLimitValues, model: string): void {
  if (!limits.allowedModels.includes(model)) {
    throw new AppError(400, 'This model is not available on your plan', 'MODEL_NOT_ALLOWED');
  }
}

/** Recorte a los límites del plan, igual para PUT /:id y el chat de prueba. */
function clampToPlan(limits: PlanLimitValues, body: Record<string, unknown>): void {
  if (typeof body['maxTokens'] === 'number') body['maxTokens'] = Math.min(body['maxTokens'], limits.maxTokensPerResponse);
  if (typeof body['contextWindowMessages'] === 'number') {
    body['contextWindowMessages'] = Math.min(body['contextWindowMessages'], limits.contextWindowMessages);
  }
  // web-81b: flags de voz e imagen del webConfig en false si el plan no los incluye
  if ('webConfig' in body) body['webConfig'] = clampWebConfigToPlan(body['webConfig'], limits);
}

/**
 * web-50b: lo que el chat de prueba acepta del formulario sin guardar. Mismo esquema que PUT /:id.
 * Las herramientas, los canales y la espera salen siempre de lo guardado.
 */
const previewOverridesSchema = agentUpdateSchema.pick({
  llmProvider: true,
  llmModel: true,
  temperature: true,
  maxTokens: true,
  contextWindowMessages: true,
  variables: true,
});

/** Se reemplaza en los tests para no llamar al modelo real. */
export const previewDeps = {
  chat: async (params: ChatParams): Promise<ChatResponse> => (await import('../services/llm.service')).chat(params),
};

// ── Multer setup ──────────────────────────────────────────────────────────────

const uploadsDir = path.join(process.cwd(), 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const AVATAR_MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const AVATAR_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

const avatarStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const dir = path.join(uploadsDir, 'avatars');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    // The extension comes from the validated mimetype, never from the client's file name.
    const ext = AVATAR_MIME_TO_EXT[file.mimetype] ?? 'bin';
    cb(null, `${randomUUID()}.${ext}`);
  },
});

const knowledgeStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const dir = path.join(uploadsDir, 'knowledge');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${randomUUID()}${ext}`);
  },
});

const uploadAvatar = multer({
  storage: avatarStorage,
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!AVATAR_MIME_TO_EXT[file.mimetype] || !AVATAR_EXTENSIONS.has(ext)) {
      cb(new Error('Only PNG, JPEG, WebP or GIF images are allowed'));
    } else {
      cb(null, true);
    }
  },
});

const uploadKnowledge = multer({
  storage: knowledgeStorage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['.pdf', '.docx', '.txt', '.md'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (!allowed.includes(ext)) {
      cb(new Error('Only PDF, DOCX, TXT, MD files are allowed'));
    } else {
      cb(null, true);
    }
  },
});

// ── Schemas ───────────────────────────────────────────────────────────────────

const toolSchema = z.object({
  type: z.enum(['scheduling', 'rag', 'custom_function', 'mcp', 'email_notification', 'link_button']),
  name: z.string().min(1).max(255),
  description: z.string().max(1000).optional(),
  config: z.record(z.unknown()),
});

const toolUpdateSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().max(1000).optional(),
  config: z.record(z.unknown()).optional(),
  isEnabled: z.boolean().optional(),
});

// MCP-specific schema. Validated only when type === 'mcp'; toolSchema keeps
// `config` as a free record so other tool types (custom_function etc.) are
// unaffected. See docs/INTEGRATION.md §3.
const mcpHeaderInputSchema = z.object({
  key: z.string().min(1).max(100).regex(/^[A-Za-z0-9-]+$/, 'Invalid header name'),
  value: z.string().max(2000),
});

const mcpConfigInputSchema = z.object({
  server_url: z.string().url(),
  name: z.string().min(1).max(100).optional().default('mcp'),
  transport: z.enum(['sse', 'streamable-http']).optional().default('sse'),
  selected_tools: z.array(z.string()).optional().default([]),
  headers: z.array(mcpHeaderInputSchema).max(20).optional().default([]),
  providerId: z.string().min(1).max(50).optional(),
});

/**
 * Validate that all required user_configurable_headers from a profile are
 * present (and meet min_length) in the supplied headers array. Throws an
 * Error with message "<headerKey>: <reason>" suitable for HTTP 400.
 *
 * Two values bypass the min_length check:
 *   - ''                            → empty signals "delete this header" (B1)
 *   - MCP_HEADER_PRESERVE_PLACEHOLDER → "do not touch existing ciphertext"
 * Either way the user is not submitting a new plaintext value, so length
 * rules don't apply.
 */
function validateProviderHeaders(
  profile: mcpProviders.MCPProviderProfile,
  headers: Array<{ key: string; value: string }>,
): void {
  const headerMap = new Map<string, string>();
  for (const h of headers) {
    if (h?.key) headerMap.set(h.key, h.value ?? '');
  }
  for (const required of profile.user_configurable_headers) {
    if (!required.required) continue;
    const value = headerMap.get(required.key);
    if (value === undefined) {
      throw new Error(`Missing required header for ${profile.name}: ${required.key}`);
    }
    if (
      value !== '' &&
      value !== MCP_HEADER_PRESERVE_PLACEHOLDER &&
      required.min_length &&
      value.length < required.min_length
    ) {
      throw new Error(`Header ${required.key} must be at least ${required.min_length} characters`);
    }
  }
}

// GET /api/agents/templates — must be before /:id routes
router.get(
  '/templates',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const templates = await agentService.getTemplates(req.org!.id);
      res.json({ templates });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/generate-prompt
router.post(
  '/generate-prompt',
  requireRole(...AGENT_ADMIN_ROLES),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { description, language = 'en' } = req.body as {
        description: string;
        language?: string;
      };
      if (!description || String(description).trim().length < 10) {
        res.status(400).json({
          error: { message: 'Description must be at least 10 characters', code: 'INVALID_INPUT' },
        });
        return;
      }
      const { generatePrompt } = await import('../services/llm.service');
      const result = await generatePrompt(String(description).trim(), String(language));
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * web-65: Crear agente con `?partnerDemo=1` crea el agente de demo del socio (uno, en la organización de
 * la que es dueño). No cuenta en el límite de agentes del plan. null = un agente normal.
 */
/** web-85: la cola de lectura de páginas para el conocimiento del agente de demo. */
export const enqueueDemoScrape = (job: { fileId: string; agentId: string; organizationId: string; url: string }) =>
  scrapingQueue.add('scrape-url', job);

async function partnerDemoFor(req: Request): Promise<string | null> {
  if (req.query['partnerDemo'] !== '1') return null;
  return resolveDemoCreation(req.user!.userId, req.org!.id);
}

/** El límite de agentes del plan, salvo para el agente de demo del socio. */
function checkAgentLimitUnlessDemo() {
  const check = checkAgentLimit();
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.query['partnerDemo'] === '1') {
      next();
      return;
    }
    void check(req, res, next);
  };
}

// POST /api/agents/from-template/:templateId — must be before /:id routes
router.post(
  '/from-template/:templateId',
  requireRole(...AGENT_ADMIN_ROLES),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const partnerDemoOf = await partnerDemoFor(req);
      const agent = await agentService.createFromTemplate(
        req.org!.id,
        req.org!.plan,
        String(req.params['templateId']),
        partnerDemoOf ? { partnerDemoOf } : {}
      );
      // web-85: el agente de demo nace con las páginas de inicio y precios del sitio
      if (partnerDemoOf) await seedDemoKnowledge(agent.id, req.org!.id, partnerDemoOf, enqueueDemoScrape);
      res.status(201).json({ agent });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/agents
router.get(
  '/',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { search, status, channel, page, limit } = req.query as Record<string, string>;
      const result = await agentService.getAgents(req.org!.id, {
        search,
        status,
        channel,
        page: page ? parseInt(page, 10) : 1,
        limit: limit ? parseInt(limit, 10) : 20,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents
router.post(
  '/',
  requireRole(...AGENT_ADMIN_ROLES),
  checkAgentLimitUnlessDemo(),
  validate(agentCreateSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const partnerDemoOf = await partnerDemoFor(req);
      const agent = await agentService.createAgent(req.org!.id, req.org!.plan, req.body, partnerDemoOf ? { partnerDemoOf } : {});
      // web-85: el agente de demo nace con las páginas de inicio y precios del sitio
      if (partnerDemoOf) await seedDemoKnowledge(agent.id, req.org!.id, partnerDemoOf, enqueueDemoScrape);
      res.status(201).json({ agent });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/agents/:id/tools
router.get(
  '/:id/tools',
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const tools = await agentService.getTools(req.org!.id, String(req.params['id']));
      res.json({ tools });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/tools — with plan enforcement
router.post(
  '/:id/tools',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  validate(toolSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      const planLimits = await agentLimits(req, agentId);
      const toolType: string = req.body.type;

      // Enforce plan limits for custom_function
      if (toolType === 'custom_function') {
        const limit = planLimits?.customFunctions ?? 0;
        if (limit === 0) {
          res.status(403).json({
            error: { message: 'Custom functions are not available in your plan. Upgrade to Starter or above.', code: 'PLAN_LIMIT_REACHED' },
          });
          return;
        }
        if (limit !== Infinity) {
          const currentCount = await agentService.countToolsByType(agentId, 'custom_function');
          if (currentCount >= limit) {
            res.status(403).json({
              error: { message: `Custom function limit reached (${limit}). Upgrade your plan to add more.`, code: 'PLAN_LIMIT_REACHED' },
            });
            return;
          }
        }
      }

      // Enforce plan limits for mcp
      if (toolType === 'mcp') {
        const limit = planLimits?.mcpServers ?? 0;
        if (limit === 0) {
          res.status(403).json({
            error: { message: 'MCP servers are not available in your plan. Upgrade to Pro or above.', code: 'PLAN_LIMIT_REACHED' },
          });
          return;
        }
        if (limit !== Infinity) {
          const currentCount = await agentService.countToolsByType(agentId, 'mcp');
          if (currentCount >= limit) {
            res.status(403).json({
              error: { message: `MCP server limit reached (${limit}). Upgrade your plan to add more.`, code: 'PLAN_LIMIT_REACHED' },
            });
            return;
          }
        }
      }

      // Enforce plan limits for email_notification
      if (toolType === 'email_notification') {
        const limit = planLimits.emailNotificationTools;
        if (limit === 0) {
          res.status(403).json({
            error: {
              message: 'Email notification tools are not available in your plan. Upgrade to Starter or above.',
              code: 'PLAN_LIMIT_REACHED',
            },
          });
          return;
        }
        if (limit !== Infinity) {
          const currentCount = await agentService.countToolsByType(agentId, 'email_notification');
          if (currentCount >= limit) {
            res.status(403).json({
              error: {
                message: `Email notification tool limit reached (${limit}). Upgrade your plan to add more.`,
                code: 'PLAN_LIMIT_REACHED',
              },
            });
            return;
          }
        }
      }

      // For MCP tools: encrypt user-supplied headers and auto-generate the
      // webhook secret. The plain secret is returned ONCE so the frontend can
      // show it for copy; subsequent reads must use /regenerate-webhook-secret.
      let plainWebhookSecret: string | null = null;
      if (toolType === 'mcp') {
        const validated = mcpConfigInputSchema.parse(req.body.config ?? {});

        // If providerId is supplied: resolve profile, validate required user
        // headers. auto_injected_headers are NOT persisted — they are resolved
        // every time from platform_settings at runtime so master keys can be
        // rotated centrally.
        if (validated.providerId) {
          const profile = await mcpProviders.findProfileById(validated.providerId);
          if (!profile || !profile.is_active || !mcpProviders.isProfileVisibleToOrg(profile, req.org!.id)) {
            res.status(400).json({
              error: { message: `Unknown or inactive MCP provider: ${validated.providerId}`, code: 'INVALID_PROVIDER' },
            });
            return;
          }
          if (!serverUrlMatchesProfile(profile, validated.server_url)) {
            res.status(400).json({
              error: { message: 'server_url does not match the selected MCP provider', code: 'PROVIDER_URL_MISMATCH' },
            });
            return;
          }
          try {
            validateProviderHeaders(profile, validated.headers);
          } catch (err) {
            res.status(400).json({ error: { message: (err as Error).message, code: 'INVALID_PROVIDER_HEADERS' } });
            return;
          }
        }

        plainWebhookSecret = generateWebhookSecret();
        req.body.config = {
          server_url: validated.server_url,
          name: validated.name,
          transport: validated.transport,
          selected_tools: validated.selected_tools,
          headers: encryptHeaders(validated.headers),
          webhookSecret_encrypted: encrypt(plainWebhookSecret),
          ...(validated.providerId ? { providerId: validated.providerId } : {}),
        };
      }

      const tool = await agentService.createTool(req.org!.id, agentId, req.body);
      if (plainWebhookSecret) {
        res.status(201).json({ tool, webhookSecret: plainWebhookSecret });
      } else {
        res.status(201).json({ tool });
      }
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/tools/mcp/test-connection — must be before /:id/tools/:toolId
router.post(
  '/:id/tools/mcp/test-connection',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      try {
        await agentService.verifyAgentOwnership(req.org!.id, String(req.params['id']));
      } catch {
        res.status(404).json({ success: false, errorCode: 'AGENT_NOT_FOUND', error: 'Agent not found' });
        return;
      }

      const { server_url, transport, headers: rawHeaders, providerId, toolId } = req.body as {
        server_url?: string;
        transport?: string;
        headers?: Array<{ key: string; value: string }>;
        providerId?: string;
        toolId?: string;
      };

      if (!server_url || typeof server_url !== 'string') {
        res.status(400).json({ success: false, error: 'server_url is required' });
        return;
      }

      const mcpTransport = (transport === 'streamable-http' ? 'streamable-http' : 'sse') as 'sse' | 'streamable-http';

      // Validate URL
      let parsed: URL;
      try {
        parsed = new URL(server_url);
      } catch {
        res.status(400).json({ success: false, error: 'Invalid URL format' });
        return;
      }

      // Require HTTPS (allow http://localhost for dev)
      const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
      if (parsed.protocol !== 'https:' && !isLocal) {
        res.status(400).json({ success: false, error: 'Server URL must use HTTPS' });
        return;
      }

      // When editing an existing tool, pre-load its persisted (encrypted)
      // headers so we can resolve any sentinel-valued entries back to their
      // real plaintext. Ownership-scoped by (toolId, agentId).
      let savedDecryptedHeaders: Record<string, string> = {};
      if (toolId && /^[0-9a-f-]{36}$/i.test(toolId)) {
        try {
          const existing = await query<{ config: { headers?: EncryptedHeader[] } }>(
            'SELECT config FROM agent_tools WHERE id = $1 AND agent_id = $2',
            [toolId, String(req.params['id'])]
          );
          const cfg = existing.rows[0]?.config;
          if (cfg?.headers) {
            savedDecryptedHeaders = decryptHeaders(cfg.headers);
          }
        } catch (err) {
          console.warn(
            '[agents] test-connection: failed to load saved headers for sentinel resolution:',
            (err as Error).message
          );
        }
      }

      // Test-time headers come from the form. For each entry:
      //   - empty value          → user intends to delete; skip
      //   - sentinel placeholder → resolve from saved ciphertext if available;
      //                            otherwise skip (treat as "nothing to test")
      //   - plain value          → use as-is
      const userExtraHeaders: Record<string, string> = {};
      if (Array.isArray(rawHeaders)) {
        for (const h of rawHeaders) {
          const k = h?.key?.trim();
          const v = h?.value;
          if (!k || typeof v !== 'string') continue;
          if (v.length === 0) continue;
          if (v === MCP_HEADER_PRESERVE_PLACEHOLDER) {
            const saved = savedDecryptedHeaders[k];
            if (saved && saved.length > 0) {
              userExtraHeaders[k] = saved;
            }
            // else: cannot resolve — skip rather than send the sentinel literal.
            continue;
          }
          userExtraHeaders[k] = v;
        }
      }

      // Resolve provider auto-injected headers BEFORE handing off to the
      // agnostic MCP client. Same merge order as worker/preview: profile
      // platform headers first, user headers may override.
      let profile: mcpProviders.MCPProviderProfile | null = null;
      let profileAutoHeaders: Record<string, string> = {};
      if (providerId) {
        profile = await mcpProviders.findProfileById(providerId);
        if (profile && profile.is_active && mcpProviders.isProfileVisibleToOrg(profile, req.org!.id)) {
          if (!serverUrlMatchesProfile(profile, server_url)) {
            res.status(400).json({
              success: false,
              errorCode: 'PROVIDER_URL_MISMATCH',
              error: 'server_url does not match the selected MCP provider',
            });
            return;
          }
          profileAutoHeaders = await mcpProviders.resolveAutoHeaders(profile);
        } else {
          profile = null;
        }
      }

      // System auto-headers — required by tenant-aware MCPs (e.g. Mastershop).
      // Test isn't tied to a real conversation/tool, so we use a fresh session
      // UUID and an ephemeral webhook secret. Real secrets are persisted only
      // on tool creation. System headers always win the merge.
      // OAuth providers without webhook events (e.g. Dropi) get none of them (same policy as buildMcpToolHeaders).
      const systemAutoHeaders: Record<string, string> = mcpOAuth.profileOmitsGenSmartHeaders(profile)
        ? {}
        : {
            'X-Agent-ID': String(req.params['id']),
            'X-Session-ID': randomUUID(),
            'X-Webhook-Secret': generateWebhookSecret(),
          };

      const extraHeaders: Record<string, string> = {
        ...profileAutoHeaders,
        ...userExtraHeaders,
        ...systemAutoHeaders,
      };

      // OAuth providers: the Bearer of the saved connection is the final layer (wins over everything).
      let oauthSessionId: string | null = null;
      if (profile && profile.oauth_config) {
        let oauthState: Partial<{ status: string }> | null = null;
        if (toolId && /^[0-9a-f-]{36}$/i.test(toolId)) {
          const r = await query<{ oauth: { status?: string } | null; provider_id: string | null }>(
            `SELECT config->'oauth' AS oauth, config->>'providerId' AS provider_id
               FROM agent_tools WHERE id = $1 AND agent_id = $2`,
            [toolId, String(req.params['id'])]
          );
          // The tool must belong to the provider in the body: never send its tokens to another provider.
          const row = r.rows[0];
          oauthState = row && row.provider_id === profile.id ? row.oauth ?? null : null;
        }
        if (!oauthState) {
          res.json({ success: false, errorCode: 'AUTH_FAILED', error: 'Connect your account first', providerName: profile.name });
          return;
        }
        try {
          const tok = await mcpOAuth.getValidAccessTokenWithSession({
            toolId: String(toolId),
            agentId: String(req.params['id']),
            providerId: profile.id,
          });
          oauthSessionId = tok.sessionId;
          extraHeaders['Authorization'] = `Bearer ${tok.accessToken}`;
        } catch (err) {
          const reconnect = err instanceof mcpOAuth.McpOAuthReconnectRequiredError;
          res.json({
            success: false,
            errorCode: 'AUTH_FAILED',
            error: reconnect ? 'The connection expired; reconnect your account' : 'Could not refresh the connection; try again',
            providerName: profile.name,
          });
          return;
        }
      }

      // Step 1: MCP handshake (tools/list). A failure here means we couldn't
      // even reach the MCP — return a handshake-specific error.
      let tools: MCPToolInfo[];
      try {
        tools = await connectAndListTools(server_url, mcpTransport, extraHeaders);
      } catch (err) {
        const message = (err as Error).message;
        console.error('[agents] MCP test-connection handshake failed:', message);
        res.json({ success: false, error: message, errorCode: 'HANDSHAKE_FAILED' });
        return;
      }

      // Step 2: If the profile defines a health-check tool, run it to validate
      // credentials end-to-end. Handshake alone passes even for revoked keys.
      if (profile && profile.health_check_tool) {
        const hc = profile.health_check_tool;
        // The selected/available tool name on the server may be prefixed
        // (mcp_<server>_<tool>) when invoked via the worker; the raw MCP tool
        // name comes back unprefixed from tools/list. Use the unprefixed name.
        const matchingTool = tools.find((t) => t.name === hc.name);
        if (!matchingTool) {
          // The provider profile claims a health-check tool that the server
          // doesn't expose — log + fall through to handshake_only rather than
          // alarm the user (server may have evolved).
          console.warn(
            `[agents] Profile ${profile.id} health_check_tool "${hc.name}" not in server tool list`
          );
          res.json({
            success: true,
            tools,
            mode: 'handshake_only',
            providerName: profile.name,
          });
          return;
        }

        try {
          const result = await executeMCPTool(
            server_url,
            hc.name,
            hc.params,
            mcpTransport,
            extraHeaders
          );
          if (result.isError) {
            if (profile.oauth_config && toolId && mcpOAuth.isRevokedToolResult(result.content)) {
              await mcpOAuth.markNeedsReconnect(String(toolId), String(req.params['id']), oauthSessionId).catch(() => {});
            }
            console.error(
              `[agents] MCP test-connection health-check tool "${hc.name}" returned error:`,
              result.content
            );
            res.json({
              success: false,
              errorCode: 'AUTH_FAILED',
              error: result.content,
              providerName: profile.name,
            });
            return;
          }
          res.json({
            success: true,
            tools,
            mode: 'full_auth',
            toolUsed: hc.name,
            providerName: profile.name,
          });
          return;
        } catch (err) {
          const message = (err as Error).message;
          console.error('[agents] MCP test-connection health-check threw:', message);
          res.json({
            success: false,
            errorCode: 'AUTH_FAILED',
            error: message,
            providerName: profile.name,
          });
          return;
        }
      }

      // Step 3: No profile or profile without health-check → handshake-only.
      res.json({
        success: true,
        tools,
        mode: 'handshake_only',
        ...(profile ? { providerName: profile.name } : {}),
      });
    } catch (err) {
      const message = (err as Error).message;
      console.error('[agents] MCP test-connection failed:', message);
      res.json({ success: false, error: message, errorCode: 'HANDSHAKE_FAILED' });
    }
  }
);

// GET /api/agents/:id/tools/mcp/providers — list active provider profiles
// (sensitive fields stripped). Used by MCPConfigurator empty-state catalog.
router.get(
  '/:id/tools/mcp/providers',
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      // Beta gating is applied per org here: the cached active list is global.
      const profiles = (await mcpProviders.listActiveProfiles()).filter((p) =>
        mcpProviders.isProfileVisibleToOrg(p, req.org!.id)
      );
      res.json({ providers: profiles.map(mcpProviders.toPublicProfile) });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/tools/mcp/tiendanube/connect-session
// Starts the OAuth connect flow: short-lived Redis session bound to this agent,
// returns the Tiendanube authorize URL. See tiendanube-connect-session.service.ts.
router.post(
  '/:id/tools/mcp/tiendanube/connect-session',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      // Throws 404 if the agent does not belong to this org.
      await agentService.getAgentById(req.org!.id, agentId);
      const sessionId = await createConnectSession({ organizationId: req.org!.id, agentId });
      const appId = process.env['TIENDANUBE_APP_ID'] ?? '42435';
      res.status(200).json({
        authorizeUrl: `https://www.tiendanube.com/apps/${appId}/authorize?state=${sessionId}`,
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/tools/mcp/:providerId/oauth/start
// Starts the MCP OAuth 2.1 (PKCE) flow for providers with oauth_config (e.g. Dropi). Returns the
// authorize URL; the provider redirects back to GET /api/oauth/:providerId/callback.
router.post(
  '/:id/tools/mcp/:providerId/oauth/start',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  rateLimiter({ windowSeconds: 60, maxRequests: 20, keyPrefix: 'mcp-oauth-start', keyFn: (req) => req.org?.id ?? null }),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      const providerId = String(req.params['providerId']);
      // Throws 404 if the agent does not belong to this org.
      await agentService.getAgentById(req.org!.id, agentId);
      const profile = await mcpOAuth.findOAuthProfileForOrg(providerId, req.org!.id);
      if (!profile) {
        res.status(404).json({ error: { message: 'Provider not found', code: 'PROVIDER_NOT_FOUND' } });
        return;
      }
      const authorizeUrl = await mcpOAuth.startAuthorization({
        organizationId: req.org!.id,
        agentId,
        userId: req.user!.userId,
        profile,
        redirectUri: `${env.API_URL}/api/oauth/${encodeURIComponent(profile.id)}/callback`,
      });
      res.status(200).json({ authorizeUrl });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/tools/mcp/:providerId/oauth/complete
// Step 2 of the OAuth flow (authenticated). The public callback only parks {state, code} in a
// single-use ticket; here the code is exchanged ONLY if the state was started by this same user,
// org, agent and provider. Errors are generic on purpose.
const oauthCompleteSchema = z.object({ ticket: z.string().regex(/^[a-f0-9]{48}$/) });
router.post(
  '/:id/tools/mcp/:providerId/oauth/complete',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  rateLimiter({ windowSeconds: 60, maxRequests: 20, keyPrefix: 'mcp-oauth-complete', keyFn: (req) => req.org?.id ?? null }),
  validate(oauthCompleteSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      const providerId = String(req.params['providerId']);
      try {
        const done = await mcpOAuth.completeAuthorizationWithTicket({
          ticket: (req.body as { ticket: string }).ticket,
          organizationId: req.org!.id,
          agentId,
          providerId,
          userId: req.user!.userId,
        });
        res.status(200).json({ success: true, toolId: done.toolId });
      } catch (err) {
        if (err instanceof mcpOAuth.McpOAuthForbiddenError) {
          res.status(403).json({ error: { message: 'Not allowed', code: 'FORBIDDEN' } });
        } else if (err instanceof mcpOAuth.McpOAuthStateError) {
          res.status(400).json({ error: { message: 'Connection session expired', code: 'CONNECT_SESSION_EXPIRED' } });
        } else if (err instanceof mcpOAuth.McpOAuthCompletionError) {
          res.status(502).json({ error: { message: 'Could not complete the connection', code: err.reason.toUpperCase() } });
        } else {
          throw err;
        }
      }
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/agents/:id/tools/mcp/resolve-profile?url=...
// Returns the matching provider profile for a pasted URL (or { profile: null }).
router.get(
  '/:id/tools/mcp/resolve-profile',
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const url = String(req.query['url'] ?? '');
      if (!url || url.length > 500) {
        res.status(400).json({ error: { message: 'Invalid url parameter', code: 'INVALID_URL' } });
        return;
      }
      const found = await mcpProviders.findProfileByUrl(url);
      const profile = found && mcpProviders.isProfileVisibleToOrg(found, req.org!.id) ? found : null;
      res.json({ profile: profile ? mcpProviders.toPublicProfile(profile) : null });
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/agents/:id/tools/:toolId
router.put(
  '/:id/tools/:toolId',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id', 'toolId'),
  validate(toolUpdateSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const toolId = String(req.params['toolId']);
      const agentId = String(req.params['id']);

      // Re-validate plan on reactivation: the creation-time gate in POST /:id/tools
      // doesn't apply here because the tool row already exists (e.g. created under a
      // higher plan, then the org downgraded to Solo). Only gates turning a
      // custom_function/mcp/email_notification tool ON — disabling is never blocked.
      const willBeEnabled = req.body.isEnabled === true
        || (req.body.isEnabled === undefined && req.body.config !== undefined);
      if (willBeEnabled) {
        const existingForPlanCheck = await query<{ type: string; is_enabled: boolean }>(
          'SELECT type, is_enabled FROM agent_tools WHERE id = $1 AND agent_id = $2',
          [toolId, agentId]
        );
        const existingType = existingForPlanCheck.rows[0]?.type;
        const existingEnabled = existingForPlanCheck.rows[0]?.is_enabled;
        const touchingEnabledState = req.body.isEnabled === true || existingEnabled === true;
        if (touchingEnabledState && existingType) {
          const planLimits = await agentLimits(req, agentId);

          if (existingType === 'custom_function' && planLimits.customFunctions === 0) {
            res.status(403).json({
              error: { message: 'Custom functions are not available in your plan. Upgrade to Starter or above.', code: 'PLAN_LIMIT_REACHED' },
            });
            return;
          }
          if (existingType === 'mcp' && planLimits.mcpServers === 0) {
            res.status(403).json({
              error: { message: 'MCP servers are not available in your plan. Upgrade to Pro or above.', code: 'PLAN_LIMIT_REACHED' },
            });
            return;
          }
          if (existingType === 'email_notification' && planLimits.emailNotificationTools === 0) {
            res.status(403).json({
              error: {
                message: 'Email notification tools are not available in your plan. Upgrade to Starter or above.',
                code: 'PLAN_LIMIT_REACHED',
              },
            });
            return;
          }
        }
      }

      // For MCP tools with a config update: re-encrypt headers, preserve any
      // header whose plain value is '' (UI sends empty when user didn't re-type
      // an existing encrypted value), and preserve the existing webhook secret.
      if (req.body.config !== undefined) {
        const existingTool = await query<{ type: string; config: Record<string, unknown> }>(
          'SELECT type, config FROM agent_tools WHERE id = $1 AND agent_id = $2',
          [toolId, agentId]
        );
        if (existingTool.rows.length > 0 && existingTool.rows[0].type === 'mcp') {
          const existingCfg = existingTool.rows[0].config as {
            headers?: EncryptedHeader[];
            webhookSecret_encrypted?: string;
            providerId?: string;
          };
          const validated = mcpConfigInputSchema.parse(req.body.config);

          // Preserve providerId across updates if not explicitly changed.
          const effectiveProviderId = validated.providerId ?? existingCfg.providerId;

          if (effectiveProviderId) {
            const profile = await mcpProviders.findProfileById(effectiveProviderId);
            // Beta gating (allowed_org_ids) only when the request SETS a provider other than the stored
            // one: an org removed from a beta keeps editing/using the tools it already created
            // (product decision; usage in worker/preview/refresh is not gated either).
            const settingNewProvider = !!validated.providerId && validated.providerId !== existingCfg.providerId;
            if (
              !profile ||
              !profile.is_active ||
              (settingNewProvider && !mcpProviders.isProfileVisibleToOrg(profile, req.org!.id))
            ) {
              res.status(400).json({
                error: { message: `Unknown or inactive MCP provider: ${effectiveProviderId}`, code: 'INVALID_PROVIDER' },
              });
              return;
            }
            if (!serverUrlMatchesProfile(profile, validated.server_url)) {
              res.status(400).json({
                error: { message: 'server_url does not match the selected MCP provider', code: 'PROVIDER_URL_MISMATCH' },
              });
              return;
            }
            try {
              validateProviderHeaders(profile, validated.headers);
            } catch (err) {
              res.status(400).json({ error: { message: (err as Error).message, code: 'INVALID_PROVIDER_HEADERS' } });
              return;
            }
          }

          // Merge headers — three cases:
          //   1. value === PRESERVE_PLACEHOLDER → keep existing ciphertext
          //      (UI echoes this when the user did not retype an encrypted value).
          //   2. value === ''                   → DELETE this header
          //      (user explicitly cleared the field; B1 hotfix).
          //   3. any other value                → encrypt as new value.
          // Empty-key entries are dropped unconditionally.
          const mergedHeaders: EncryptedHeader[] = [];
          for (const h of validated.headers) {
            if (!h.key || h.key.trim().length === 0) continue;
            if (h.value === MCP_HEADER_PRESERVE_PLACEHOLDER) {
              const prior = existingCfg.headers?.find((eh) => eh.key === h.key);
              if (prior) mergedHeaders.push(prior);
              // else: nothing to preserve — drop.
            } else if (h.value === '') {
              // Explicit delete — do not push.
              continue;
            } else {
              mergedHeaders.push({ key: h.key, value_encrypted: encrypt(h.value) });
            }
          }

          req.body.config = {
            server_url: validated.server_url,
            name: validated.name,
            transport: validated.transport,
            selected_tools: validated.selected_tools,
            headers: mergedHeaders,
            // Preserve secret — rotation is explicit via /regenerate-webhook-secret
            webhookSecret_encrypted: existingCfg.webhookSecret_encrypted,
            ...(effectiveProviderId ? { providerId: effectiveProviderId } : {}),
            // config.oauth is not handled here: agentService.updateTool always keeps the DB's copy.
          };
        }
      }

      const tool = await agentService.updateTool(
        req.org!.id,
        agentId,
        toolId,
        req.body
      );

      // Invalidate MCP tool cache if config changed
      if (tool && tool.type === 'mcp') {
        await redis.del(`mcp:tools:${toolId}`).catch(() => {});
      }

      res.json({ tool });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/tools/:toolId/regenerate-webhook-secret
// Rotates the secret used both as outbound X-Webhook-Secret header AND inbound
// HMAC key. Returns plain text ONCE — the dropshipper must update their MCP
// server with the new value or webhooks will fail HMAC verification.
router.post(
  '/:id/tools/:toolId/regenerate-webhook-secret',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id', 'toolId'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      const toolId = String(req.params['toolId']);

      // Verify the agent belongs to the org and the tool is MCP
      const existing = await query<{ type: string; config: Record<string, unknown>; agent_org: string }>(
        `SELECT t.type, t.config, a.organization_id AS agent_org
         FROM agent_tools t
         JOIN agents a ON a.id = t.agent_id
         WHERE t.id = $1 AND t.agent_id = $2`,
        [toolId, agentId]
      );
      if (existing.rows.length === 0 || existing.rows[0].agent_org !== req.org!.id) {
        res.status(404).json({ error: { message: 'Tool not found', code: 'NOT_FOUND' } });
        return;
      }
      if (existing.rows[0].type !== 'mcp') {
        res.status(400).json({ error: { message: 'Not an MCP tool', code: 'INVALID_TOOL_TYPE' } });
        return;
      }

      const newSecret = generateWebhookSecret();
      // Atomic single-key update: never rewrites the whole config (config.oauth may be rotated concurrently).
      await query(
        `UPDATE agent_tools
            SET config = jsonb_set(config, '{webhookSecret_encrypted}', to_jsonb($1::text), true), updated_at = NOW()
          WHERE id = $2 AND agent_id = $3`,
        [encrypt(newSecret), toolId, agentId]
      );

      // Invalidate MCP tool cache so the worker picks up the new secret on next call
      await redis.del(`mcp:tools:${toolId}`).catch(() => {});

      res.json({ webhookSecret: newSecret });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/agents/:id/tools/:toolId
router.delete(
  '/:id/tools/:toolId',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id', 'toolId'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const toolId = String(req.params['toolId']);

      // Invalidate MCP tool cache before deletion
      await redis.del(`mcp:tools:${toolId}`).catch(() => {});

      await agentService.deleteTool(
        req.org!.id,
        String(req.params['id']),
        toolId
      );
      res.json({ message: 'Tool deleted successfully' });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/agents/:id/pricing — Mastershop catalog + sale-price overrides
router.get(
  '/:id/pricing',
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { listCatalogWithPrices } = await import('../services/mastershop-pricing.service');
      const prices = await listCatalogWithPrices(req.org!.id, String(req.params['id']));
      res.json({ prices });
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/agents/:id/pricing — batch-update sale-price overrides
router.put(
  '/:id/pricing',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { prices } = req.body as {
        prices: { idProduct: string; idVariant: string | null; salePrice: number }[];
      };
      if (!Array.isArray(prices) || prices.length === 0) {
        res.status(400).json({ error: { message: 'prices must be a non-empty array', code: 'INVALID_INPUT' } });
        return;
      }
      const { updatePrices } = await import('../services/mastershop-pricing.service');
      await updatePrices(req.org!.id, String(req.params['id']), prices);
      res.json({ message: 'Prices updated successfully' });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/tools/:toolId/test
router.post(
  '/:id/tools/:toolId/test',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id', 'toolId'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await agentService.testTool(
        req.org!.id,
        String(req.params['id']),
        String(req.params['toolId']),
        (req.body as { params?: Record<string, unknown> }).params ?? {}
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/tools/:toolId/test-email-notification
router.post(
  '/:id/tools/:toolId/test-email-notification',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id', 'toolId'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      const toolId = String(req.params['toolId']);

      const toolResult = await query<{
        id: string;
        type: string;
        name: string;
        config: Record<string, unknown>;
      }>(
        `SELECT t.id, t.type, t.name, t.config
         FROM agent_tools t
         JOIN agents a ON a.id = t.agent_id
         WHERE t.id = $1 AND a.id = $2 AND a.organization_id = $3`,
        [toolId, agentId, req.org!.id]
      );

      const tool = toolResult.rows[0];
      if (!tool || tool.type !== 'email_notification') {
        res.status(404).json({ error: { message: 'Email notification tool not found', code: 'NOT_FOUND' } });
        return;
      }

      const cfg = tool.config as unknown as EmailNotificationToolConfig;

      if (!cfg.recipientEmail) {
        res.status(400).json({ success: false, message: 'Tool has no recipient email configured' });
        return;
      }

      // Generate dummy values for each parameter
      const dummyArgs: Record<string, unknown> = {};
      for (const param of cfg.parameters || []) {
        if (param.type === 'number') {
          dummyArgs[param.name] = 100;
        } else if (param.type === 'boolean') {
          dummyArgs[param.name] = true;
        } else {
          dummyArgs[param.name] = `[Test value for ${param.name}]`;
        }
      }

      const { sendRendered } = await import('../config/email');
      const { agentNotificationTestEmail, buildFromAddress } = await import('../emails');
      const { getOrgOwnerLanguage } = await import('../services/email-language.service');
      const { env } = await import('../config/env');

      const testEmail = agentNotificationTestEmail(
        { subject: cfg.subject, toolName: tool.name, recipient: cfg.recipientEmail, sampleParams: dummyArgs },
        await getOrgOwnerLanguage(req.org!.id)
      );
      const fromAddress = cfg.fromName ? buildFromAddress(cfg.fromName, env.SMTP_FROM) : undefined;

      try {
        await sendRendered(cfg.recipientEmail, testEmail, {
          cc: cfg.ccEmails,
          from: fromAddress,
          replyTo: cfg.replyTo,
        });
        res.json({ success: true, message: `Test email sent to ${cfg.recipientEmail}` });
      } catch (err) {
        res.json({ success: false, message: `Failed: ${(err as Error).message}` });
      }
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/duplicate — must be before /:id routes
router.post(
  '/:id/duplicate',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agent = await agentService.duplicateAgent(
        req.org!.id,
        String(req.params['id']),
        req.org!.plan
      );
      res.status(201).json({ agent });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/avatar
router.post(
  '/:id/avatar',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  // Ownership first, so multer never writes a file for an agent of another organization.
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await agentService.verifyAgentOwnership(req.org!.id, String(req.params['id']));
    } catch {
      res.status(404).json({ error: { message: 'Agent not found', code: 'AGENT_NOT_FOUND' } });
      return;
    }
    next();
  },
  uploadAvatar.single('avatar'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const file = req.file;
    const removeFile = async (): Promise<void> => {
      if (!file) return;
      try {
        await fs.promises.unlink(file.path);
      } catch {
        // best effort
      }
    };
    try {
      if (!file) {
        res.status(400).json({ error: { message: 'No file uploaded', code: 'MISSING_FILE' } });
        return;
      }
      // Trust the content, not the declared type: the real bytes must match the mimetype.
      const head = Buffer.alloc(12);
      const handle = await fs.promises.open(file.path, 'r');
      let bytesRead = 0;
      try {
        ({ bytesRead } = await handle.read(head, 0, 12, 0));
      } finally {
        await handle.close();
      }
      if (detectImageMime(head.subarray(0, bytesRead)) !== file.mimetype) {
        await removeFile();
        res.status(400).json({ error: { message: 'Invalid image file', code: 'INVALID_IMAGE' } });
        return;
      }
      const apiBase = process.env['API_BASE_URL'] ?? 'http://localhost:4000';
      const avatarUrl = `${apiBase}/uploads/avatars/${file.filename}`;
      let agent;
      try {
        agent = await agentService.updateAgent(req.org!.id, String(req.params['id']), {
          avatarUrl,
        });
      } catch (err) {
        await removeFile();
        throw err;
      }
      res.json({ avatarUrl: agent.avatarUrl });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/agents/:id/knowledge
router.get(
  '/:id/knowledge',
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const files = await agentService.getKnowledgeFiles(req.org!.id, String(req.params['id']));
      res.json({ files });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/knowledge (file upload)
router.post(
  '/:id/knowledge',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  checkKnowledgeLimit(),
  // Ownership first, so multer never writes a file for an agent of another organization.
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await agentService.verifyAgentOwnership(req.org!.id, String(req.params['id']));
    } catch {
      res.status(404).json({ error: { message: 'Agent not found', code: 'AGENT_NOT_FOUND' } });
      return;
    }
    next();
  },
  uploadKnowledge.single('file'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const uploaded = req.file;
    // Any exit without a stored knowledge row must not leave the uploaded file on disk.
    let keepUpload = false;
    try {
      const agentId = String(req.params['id']);
      const fileLimit = (await agentLimits(req, agentId)).knowledgeFiles;

      // Check file limit
      const existingFiles = await agentService.getKnowledgeFiles(req.org!.id, agentId);
      if (fileLimit !== Infinity && existingFiles.length >= fileLimit) {
        res.status(403).json({
          error: { message: `File limit reached (${fileLimit}). Upgrade your plan to add more.`, code: 'PLAN_LIMIT_REACHED' },
        });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ error: { message: 'No file uploaded', code: 'MISSING_FILE' } });
        return;
      }

      const ext = path.extname(file.originalname).toLowerCase().slice(1);
      const knowledgeFile = await agentService.createKnowledgeFile(req.org!.id, agentId, {
        filename: file.originalname,
        fileType: ext,
        filePath: file.path,
        fileSize: file.size,
      });
      keepUpload = true; // the row owns the file from here on

      // Enqueue RAG processing job
      const ragEnqueued = await ragQueue.add('process-file', {
        fileId: knowledgeFile.id,
        agentId,
        organizationId: req.org!.id,
      }).catch(async (err) => {
        console.error('[agents] Failed to enqueue RAG job:', err);
        await query(
          `UPDATE knowledge_files SET status = 'error', error_message = $1, updated_at = NOW() WHERE id = $2 AND agent_id = $3`,
          ['Processing queue unavailable. Click reprocess to retry.', knowledgeFile.id, agentId]
        ).catch(() => {});
        return null;
      });

      console.log(`[agents] File ${knowledgeFile.id} uploaded, RAG job: ${ragEnqueued ? String(ragEnqueued.id) : 'FAILED'}`);
      res.status(201).json({ file: knowledgeFile });
    } catch (err) {
      next(err);
    } finally {
      if (!keepUpload && uploaded) await unlinkInside(uploaded.path, path.join(uploadsDir, 'knowledge'));
    }
  }
);

// POST /api/agents/:id/knowledge/web
router.post(
  '/:id/knowledge/web',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  checkKnowledgeLimit(),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      const { url } = req.body as { url?: string };
      if (!url) {
        res.status(400).json({ error: { message: 'URL is required', code: 'MISSING_URL' } });
        return;
      }
      // Validate URL (public https destination only)
      try {
        await assertSafeUrl(url);
      } catch {
        res.status(400).json({ error: { message: 'Invalid or not allowed URL', code: 'INVALID_URL' } });
        return;
      }

      const fileLimit = (await agentLimits(req, agentId)).knowledgeFiles;
      const existingFiles = await agentService.getKnowledgeFiles(req.org!.id, agentId);
      if (fileLimit !== Infinity && existingFiles.length >= fileLimit) {
        res.status(403).json({
          error: { message: `File limit reached (${fileLimit}). Upgrade your plan to add more.`, code: 'PLAN_LIMIT_REACHED' },
        });
        return;
      }

      const file = await agentService.createKnowledgeFileFromUrl(req.org!.id, agentId, url);

      // Enqueue scraping job
      const scrapeEnqueued = await scrapingQueue.add('scrape-url', {
        fileId: file.id,
        agentId,
        organizationId: req.org!.id,
        url,
      }).catch(async (err) => {
        console.error('[agents] Failed to enqueue scraping job:', err);
        await query(
          `UPDATE knowledge_files SET status = 'error', error_message = $1, updated_at = NOW() WHERE id = $2 AND agent_id = $3`,
          ['Processing queue unavailable. Click reprocess to retry.', file.id, agentId]
        ).catch(() => {});
        return null;
      });

      console.log(`[agents] URL ${file.id} added, scraping job: ${scrapeEnqueued ? String(scrapeEnqueued.id) : 'FAILED'}`);
      res.status(201).json({ file });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/knowledge/:fileId/reprocess
router.post(
  '/:id/knowledge/:fileId/reprocess',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id', 'fileId'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const file = await agentService.reprocessKnowledgeFile(
        req.org!.id,
        String(req.params['id']),
        String(req.params['fileId'])
      );

      // Re-enqueue appropriate processing job
      if (file.fileType === 'web') {
        try {
          await assertSafeUrl(file.sourceUrl ?? '');
        } catch {
          await query(
            `UPDATE knowledge_files SET status = 'error', error_message = 'URL not allowed', updated_at = NOW() WHERE id = $1 AND agent_id = $2`,
            [file.id, String(req.params['id'])]
          ).catch(() => {});
          res.status(400).json({ error: { message: 'Invalid or not allowed URL', code: 'INVALID_URL' } });
          return;
        }
        await scrapingQueue.add('scrape-url', {
          fileId: file.id,
          agentId: String(req.params['id']),
          organizationId: req.org!.id,
          url: file.sourceUrl ?? '',
        }).catch(async (err) => {
          console.error('[agents] Failed to re-enqueue scraping job:', err);
          await query(
            `UPDATE knowledge_files SET status = 'error', error_message = $1, updated_at = NOW() WHERE id = $2 AND agent_id = $3`,
            ['Processing queue unavailable. Try again later.', file.id, String(req.params['id'])]
          ).catch(() => {});
        });
      } else {
        await ragQueue.add('process-file', {
          fileId: file.id,
          agentId: String(req.params['id']),
          organizationId: req.org!.id,
        }).catch(async (err) => {
          console.error('[agents] Failed to re-enqueue RAG job:', err);
          await query(
            `UPDATE knowledge_files SET status = 'error', error_message = $1, updated_at = NOW() WHERE id = $2 AND agent_id = $3`,
            ['Processing queue unavailable. Try again later.', file.id, String(req.params['id'])]
          ).catch(() => {});
        });
      }

      res.json({ file });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/agents/:id/knowledge/:fileId/text — text of a .md/.txt source (web-53: the wizard's FAQ file)
router.get(
  '/:id/knowledge/:fileId/text',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id', 'fileId'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const file = await agentService.getKnowledgeFileForText(req.org!.id, String(req.params['id']), String(req.params['fileId']));
      const result = await readKnowledgeText(file, path.join(uploadsDir, 'knowledge'));
      if (!result.ok) {
        const status = result.reason === 'missing' ? 404 : 400;
        res.status(status).json({ error: { message: 'File text not available', code: `FILE_TEXT_${result.reason.toUpperCase()}` } });
        return;
      }
      res.json({ text: result.text });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/agents/:id/knowledge/:fileId
router.delete(
  '/:id/knowledge/:fileId',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id', 'fileId'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await agentService.deleteKnowledgeFile(
        req.org!.id,
        String(req.params['id']),
        String(req.params['fileId'])
      );
      res.json({ message: 'File deleted successfully' });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/agents/:id/config-schema
// Returns the effective config variables schema (template ⨁ overrides),
// merged and ordered, plus the agent's current values.
router.get(
  '/:id/config-schema',
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await agentService.getConfigSchema(req.org!.id, String(req.params['id']));
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/agents/:id/config-values
// Body: { values: { [key: string]: any } }
// Partial update — validates against the effective schema, then JSONB-merges.
router.patch(
  '/:id/config-values',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = req.body as { values?: Record<string, unknown> };
      if (!body || typeof body !== 'object' || !body.values || typeof body.values !== 'object') {
        res.status(400).json({ error: { message: '`values` object is required', code: 'INVALID_INPUT' } });
        return;
      }
      const result = await agentService.patchConfigValues(
        req.org!.id,
        String(req.params['id']),
        body.values
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/agents/:id/config-overrides
// Body: { overrides: ConfigVariableSchema[] }
// Replaces the agent's schema overrides entirely.
router.put(
  '/:id/config-overrides',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = req.body as { overrides?: unknown };
      const result = await agentService.replaceConfigOverrides(
        req.org!.id,
        String(req.params['id']),
        body?.overrides ?? []
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/agents/:id
router.get(
  '/:id',
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      const agent = await agentService.getAgentById(req.org!.id, agentId);
      // Agente de una tienda Tiendanube: la app (NubeSDK) instala el widget sola. Mismas condiciones que
      // GET /api/widget/tiendanube/resolve (organización tiendanube + herramienta MCP de tiendanube activa).
      const nube = await query(
        `SELECT 1
         FROM agents a
         JOIN organizations o ON o.id = a.organization_id
         JOIN agent_tools t ON t.agent_id = a.id
         WHERE a.id = $1
           AND o.billing_source = 'tiendanube'
           AND t.type = 'mcp'
           AND t.config->>'providerId' = 'tiendanube'
           AND t.is_enabled = true
         LIMIT 1`,
        [agentId]
      );
      res.json({ agent: { ...agent, tiendanubeWidget: (nube.rowCount ?? 0) > 0 } });
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/agents/:id
router.put(
  '/:id',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  validate(agentUpdateSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      // Plan enforcement for maxTokens and contextWindowMessages
      const body = req.body as Record<string, unknown>;
      const limits = await agentLimits(req, String(req.params['id']));
      clampToPlan(limits, body);
      // web-50b: un modelo nuevo tiene que estar en el plan (el que ya tenía guardado se respeta)
      // web-80: también el que ya tenía guardado (un modelo retirado no se vuelve a guardar)
      if (typeof body['llmModel'] === 'string') assertModelAllowed(limits, body['llmModel']);

      const agent = await agentService.updateAgent(req.org!.id, String(req.params['id']), body, { userId: req.user!.userId });
      // web-51b: el widget lee su configuración (nombre, canales, chat web) de una caché de 5 min: se
      // borra al guardar para que el cambio llegue al momento
      await redis.del(widgetConfigCacheKey(agent.id)).catch(() => undefined);
      res.json({ agent });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/agents/:id/delete-impact — web-59: qué se borra y qué se queda al borrar el agente (solo lee).
router.get(
  '/:id/delete-impact',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const impact = await agentService.getAgentDeleteImpact(req.org!.id, String(req.params['id']));
      res.json({ impact });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/agents/:id
router.delete(
  '/:id',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await agentService.deleteAgent(req.org!.id, String(req.params['id']));
      res.json({ message: 'Agent deleted successfully' });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/publish
router.post(
  '/:id/publish',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await agentService.publishAgent(
        req.org!.id,
        String(req.params['id']),
        req.user!.userId
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/agents/:id/versions
router.get(
  '/:id/versions',
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const versions = await agentService.getVersions(req.org!.id, String(req.params['id']));
      res.json({ versions });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/rollback/:versionId
router.post(
  '/:id/rollback/:versionId',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id', 'versionId'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await agentService.rollbackAgent(
        req.org!.id,
        String(req.params['id']),
        String(req.params['versionId']),
        req.user!.userId
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/preview — Enhanced with tools, RAG, variable capture, persistent history
router.post(
  '/:id/preview',
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    // Server receipt time of this preview message (dropi_confirmar_pedido time rule).
    const receivedAt = Date.now();
    try {
      const agentId = String(req.params['id']);
      const { message, systemPrompt } = req.body as {
        message: string;
        systemPrompt?: string;
      };

      if (!message?.trim()) {
        res.status(400).json({ error: { message: 'Message is required', code: 'MISSING_MESSAGE' } });
        return;
      }

      // web-50b: los valores del formulario sin guardar (todo opcional; no se guarda nada)
      const rawOverrides: Record<string, unknown> = {};
      for (const k of ['llmProvider', 'llmModel', 'temperature', 'maxTokens', 'contextWindowMessages', 'variables']) {
        if ((req.body as Record<string, unknown>)[k] !== undefined) rawOverrides[k] = (req.body as Record<string, unknown>)[k];
      }
      const parsedOverrides = previewOverridesSchema.safeParse(rawOverrides);
      if (!parsedOverrides.success) {
        res.status(400).json({
          error: { message: 'Validation error', code: 'VALIDATION_ERROR', details: parsedOverrides.error.errors },
        });
        return;
      }
      const overrides = parsedOverrides.data as Record<string, unknown>;
      const previewLimits = await agentLimits(req, String(req.params['id']));
      clampToPlan(previewLimits, overrides);
      if (typeof overrides['llmModel'] === 'string') assertModelAllowed(previewLimits, overrides['llmModel']);

      const { redis } = await import('../config/redis');
      const chat = previewDeps.chat;
      const {
        buildVariableCaptureInstructions,
        captureVariableToolDef,
      } = await import('../services/variable-capture.service');
      const { sendMediaToolDef } = await import('../services/send-media.service');
      const { requestHumanHandoffToolDef, buildHumanHandoffPromptBlock } = await import('../services/human-handoff.service');
      const { validateMediaUrl } = await import('../services/media-validator.service');
      const { queryKnowledgeBase, hasKnowledgeBase } = await import('../services/rag.service');
      const { executeCustomFunction } = await import('../services/custom-function.service');
      const { revealCustomFunctionConfig } = await import('../services/secret-fields');

      // Fetch agent (con los valores del formulario encima, solo para esta respuesta)
      const agentResult = {
        ...(await agentService.getAgentById(req.org!.id, agentId)),
        ...(overrides as Partial<Awaited<ReturnType<typeof agentService.getAgentById>>>),
      };
      // web-80: un modelo guardado que ya no está permitido responde con Haiku 5.5
      const resolvedModel = resolveAgentLlmModel(agentResult.llmProvider, agentResult.llmModel);
      if (resolvedModel.replaced) {
        console.warn('[preview] retired model replaced by the default model');
        agentResult.llmProvider = resolvedModel.provider;
        agentResult.llmModel = resolvedModel.model;
      }

      const previewKey = `preview:${agentId}:${req.user!.userId}`;
      const previewSessionKey = `preview-session:${agentId}:${req.user!.userId}`;
      const TTL = 30 * 60; // 30 minutes

      // Stable per-(agent,user) session UUID for MCP X-Session-ID. Mirrors the
      // worker's behaviour where one conversation = one session = persistent
      // cart on the MCP side. Reset alongside preview history.
      let previewSessionId = await redis.get(previewSessionKey);
      if (!previewSessionId) {
        previewSessionId = randomUUID();
        await redis.set(previewSessionKey, previewSessionId, 'EX', TTL);
      }

      // Load stored history
      const rawHistory = await redis.get(previewKey);
      const history: Array<{ role: 'user' | 'assistant'; content: string; metadata?: Record<string, unknown> }> =
        rawHistory
          ? (JSON.parse(rawHistory) as Array<{ role: 'user' | 'assistant'; content: string; metadata?: Record<string, unknown> }>)
          : [];
      // Captured variables persist across preview turns (parity with conversations.captured_variables).
      const previewVarsKey = `preview-vars:${agentId}:${req.user!.userId}`;
      const rawVars = await redis.get(previewVarsKey);
      const capturedVars: Record<string, string> = rawVars ? (JSON.parse(rawVars) as Record<string, string>) : {};

      // Build system prompt
      // Day 21: inject {{config.X}} placeholders BEFORE appending variable
      // capture instructions / RAG / scheduling. Worker and preview must
      // agree on substitution semantics — both go through
      // agent-config.service.renderSystemPromptWithConfig.
      const {
        renderSystemPromptWithConfig: injectConfig,
        loadAgentConfigForDeepInject,
        buildAdReferralContext,
      } = await import('../services/agent-config.service');
      const variables = Array.isArray(agentResult.variables) ? agentResult.variables : [];
      const variableInstructions = buildVariableCaptureInstructions(
        variables as Parameters<typeof buildVariableCaptureInstructions>[0]
      );
      const rawPrompt = systemPrompt ?? agentResult.systemPrompt ?? '';
      let fullSystemPrompt = await injectConfig(agentId, rawPrompt);
      // web-76d: las variables de contacto quedan tal cual en el system estable; su valor (el número de
      // ejemplo: la vista previa no tiene remitente real de WhatsApp) va en el bloque por conversación.
      if (variableInstructions) fullSystemPrompt += '\n\n' + variableInstructions;
      // web-76c: mismo reparto que el worker: system estable (cacheado) + bloque del turno en el mensaje nuevo.
      const stableBlocks: string[] = [fullSystemPrompt];
      const turnBlocks: Array<string | null> = [];
      turnBlocks.push(
        buildCapturedValuesBlock(capturedVars, (variables as Array<{ name: string }>).map((v) => v.name)) || null
      );

      // RAG context (turno)
      const hasRAG = await hasKnowledgeBase(agentId);
      if (hasRAG) {
        turnBlocks.push((await queryKnowledgeBase(agentId, message.trim())) || null);
      }

      // Click-to-WhatsApp Ad referral context — preview has no real conversation
      // row (it's a sandbox keyed by agentId+userId), so there's no
      // channel_metadata to read. Kept for parity with message.worker.ts: this
      // always resolves to null in preview, which is the correct behavior.
      const previewReferralContext = buildAdReferralContext(undefined, undefined);

      // Fetch tools
      const toolsResult = await query<{
        id: string;
        type: string;
        name: string;
        description: string | null;
        config: Record<string, unknown>;
        is_enabled: boolean;
      }>(
        'SELECT id, type, name, description, config, is_enabled FROM agent_tools WHERE agent_id = $1 AND is_enabled = true ORDER BY created_at, id',
        [agentId]
      );

      const llmTools: Array<{ name: string; description: string; parameters: Record<string, unknown> }> = [];
      if (variables.length > 0) llmTools.push(captureVariableToolDef);

      // send_media is always available in preview (will be mocked — no real send)
      llmTools.push(sendMediaToolDef);

      // web-78: "Botón con enlace" simulado en la vista previa (se valida igual que en producción, no se envía)
      const { linkButtonToolDef, prepareLinkButton } = await import('../services/link-button.service');
      const previewLinkTool = toolsResult.rows.find((t) => t.type === 'link_button' && t.is_enabled);
      if (previewLinkTool) llmTools.push(linkButtonToolDef);

      // request_human_handoff is simulated in preview (no send, no Redis, no notifications)
      const previewHandoff = agentResult.handoffConfig;
      const previewHandoffActive =
        previewHandoff.enabled && previewHandoff.contacts.length > 0 && req.org!.plan !== 'solo';
      if (previewHandoffActive) {
        llmTools.push(requestHumanHandoffToolDef);
        // Preview has no real conversation or contact, so the customer's name is unknown.
        turnBlocks.push(buildHumanHandoffPromptBlock(null));
      }

      for (const tool of toolsResult.rows) {
        if (tool.type === 'custom_function' && tool.is_enabled) {
          // Convert params array to JSON Schema (same fix as message.worker.ts)
          let parameters: Record<string, unknown>;
          const rawParams = tool.config['parameters'] ?? tool.config['params'];

          if (Array.isArray(rawParams)) {
            const properties: Record<string, { type: string; description: string }> = {};
            const required: string[] = [];
            for (const p of rawParams as Array<{ name: string; type: string; required?: boolean; description?: string }>) {
              if (!p.name) continue;
              properties[p.name] = {
                type: p.type || 'string',
                description: p.description || p.name,
              };
              if (p.required) required.push(p.name);
            }
            parameters = { type: 'object', properties, required };
          } else if (rawParams && typeof rawParams === 'object' && (rawParams as Record<string, unknown>)['type'] === 'object') {
            parameters = rawParams as Record<string, unknown>;
          } else {
            parameters = { type: 'object', properties: {}, required: [] };
          }

          llmTools.push({
            name: tool.name.replace(/\s+/g, '_').toLowerCase(),
            description: tool.description ?? tool.name,
            parameters,
          });
        }
        if (tool.type === 'email_notification' && tool.is_enabled) {
          const cfg = tool.config as unknown as EmailNotificationToolConfig;
          llmTools.push(
            buildEmailNotificationToolDef(tool.name, tool.description ?? tool.name, cfg)
          );
        }
        if (tool.type === 'scheduling') {
          const { resolveCalendarIds } = await import('../services/calendar.service');
          const calendarIds = resolveCalendarIds(tool.config as Record<string, unknown>);
          const hasMultipleCalendars = calendarIds.length > 1;

          llmTools.push(
            {
              name: 'check_availability',
              description: 'Check available appointment slots for a given date. Use when the user wants to schedule or book an appointment.',
              parameters: {
                type: 'object',
                properties: {
                  date: { type: 'string', description: 'Date to check availability (YYYY-MM-DD)' },
                  ...(hasMultipleCalendars ? {
                    calendar_id: { type: 'string', description: 'ID of the specific calendar to check availability on. You MUST determine the correct calendar based on the conversation context and your instructions.' },
                  } : {}),
                },
                required: hasMultipleCalendars ? ['date', 'calendar_id'] : ['date'],
              },
            },
            {
              name: 'book_appointment',
              description: 'Book an appointment at a specific date and time. Use after the user confirms a slot.',
              parameters: {
                type: 'object',
                properties: {
                  date: { type: 'string', description: 'Appointment date (YYYY-MM-DD)' },
                  time: { type: 'string', description: 'Appointment start time (HH:MM)' },
                  name: { type: 'string', description: 'Name of the person booking' },
                  ...(hasMultipleCalendars ? {
                    calendar_id: { type: 'string', description: 'ID of the specific calendar to book on. You MUST determine the correct calendar based on the conversation context and your instructions.' },
                  } : {}),
                },
                required: hasMultipleCalendars ? ['date', 'time', 'calendar_id'] : ['date', 'time'],
              },
            }
          );
        }
      }

      // MCP tools — same loading pattern as message.worker.ts (with cache),
      // but using previewSessionId for X-Session-ID so the preview chat shares
      // a cart/session with the MCP across turns until /preview/reset.
      const mcpToolMap: Record<string, {
        serverUrl: string;
        originalToolName: string;
        transport: 'sse' | 'streamable-http';
        extraHeaders: Record<string, string>;
        oauth: mcpOAuth.McpOAuthContext | null;
      }> = {};
      const MCP_TOOLS_CACHE_TTL = 3600;
      // Dropi with a valid OAuth connection: sales tools instead of the raw ones (same rule as the worker).
      let dropiBinding: DropiSalesBinding | null = null;

      for (const tool of toolsResult.rows) {
        if (tool.type !== 'mcp' || !tool.is_enabled) continue;

        const cfg = tool.config as {
          server_url?: string;
          serverUrl?: string;
          name?: string;
          serverName?: string;
          transport?: string;
          selected_tools?: string[];
          headers?: EncryptedHeader[];
          webhookSecret_encrypted?: string;
          providerId?: string;
          oauth?: Partial<StoredOAuth>;
        };

        const serverUrl = cfg.server_url ?? cfg.serverUrl ?? '';
        const serverName = cfg.name ?? cfg.serverName ?? 'mcp';
        const selectedTools = cfg.selected_tools ?? [];
        const mcpTransport = (cfg.transport === 'streamable-http' ? 'streamable-http' : 'sse') as 'sse' | 'streamable-http';

        if (!serverUrl || (selectedTools.length === 0 && requiresSelectedTools(cfg))) continue;

        // Same 3-layer merge as message.worker.ts (profile → user → system) + OAuth Bearer as final layer.
        let built: mcpOAuth.BuiltMcpHeaders;
        try {
          built = await mcpOAuth.buildMcpToolHeaders({
            logPrefix: '[preview]',
            toolId: tool.id,
            agentId,
            sessionId: previewSessionId,
            serverUrl,
            cfg,
          });
        } catch (err) {
          console.error(`[preview] Failed to build MCP headers for tool ${tool.id}:`, (err as Error).message);
          continue;
        }
        if (built.needsReconnect) continue;
        const allHeaders = built.headers;
        const toolOAuth = built.oauth;

        const exposure = mcpToolExposure(cfg, built);
        if (exposure !== 'raw') {
          if (exposure === 'dropi_sales' && toolOAuth && !dropiBinding) {
            dropiBinding = { toolId: tool.id, serverUrl, transport: mcpTransport, headers: allHeaders, oauth: toolOAuth };
            llmTools.push(...dropiSalesToolDefinitions);
          }
          continue;
        }

        try {
          const cacheKey = `mcp:tools:${tool.id}`;
          let toolDefs: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> | null = null;

          const cached = await redis.get(cacheKey).catch(() => null);
          if (cached) {
            try { toolDefs = JSON.parse(cached) as typeof toolDefs; } catch { toolDefs = null; }
          }
          if (!toolDefs) {
            toolDefs = await connectAndListTools(serverUrl, mcpTransport, allHeaders);
            await redis.setex(cacheKey, MCP_TOOLS_CACHE_TTL, JSON.stringify(toolDefs)).catch(() => {});
          }

          const sanitizedServerName = sanitizeName(serverName);
          for (const toolDef of toolDefs) {
            if (!selectedTools.includes(toolDef.name)) continue;
            const prefixedName = `mcp_${sanitizedServerName}_${sanitizeName(toolDef.name)}`;
            llmTools.push({
              name: prefixedName,
              description: `[MCP:${serverName}] ${toolDef.description}`,
              parameters: toolDef.inputSchema as Record<string, unknown>,
            });
            mcpToolMap[prefixedName] = {
              serverUrl,
              originalToolName: toolDef.name,
              transport: mcpTransport,
              extraHeaders: allHeaders,
              oauth: toolOAuth,
            };
          }
        } catch (err) {
          console.error(`[preview] Failed to load MCP tools for tool ${tool.id}:`, (err as Error).message);
        }
      }

      // Add scheduling instructions to system prompt if a scheduling tool is enabled
      if (toolsResult.rows.some((t) => t.type === 'scheduling')) {
        const { resolveCalendarIds } = await import('../services/calendar.service');
        const todayDate = new Date().toISOString().split('T')[0];
        const todayDay = new Date().toLocaleDateString('en-US', { weekday: 'long' });
        const currentYear = new Date().getFullYear();

        const schedulingTool = toolsResult.rows.find((t) => t.type === 'scheduling');
        const calendarIds = schedulingTool ? resolveCalendarIds(schedulingTool.config as Record<string, unknown>) : [];

        if (calendarIds.length > 1) {
          const calResult = await query<{ id: string; name: string }>(
            'SELECT id, name FROM calendars WHERE id = ANY($1::uuid[])',
            [calendarIds]
          );
          const calList = calResult.rows.map((c) => `- "${c.name}" → calendar_id: ${c.id}`).join('\n');

          stableBlocks.push(`Today's date is ${todayDate} (${todayDay}). Always use the current year (${currentYear}) when interpreting user-mentioned dates and always output dates in YYYY-MM-DD format.\n\nYou have access to a scheduling system with multiple calendars:\n${calList}\n\nIMPORTANT: Use your system prompt instructions and the conversation context to determine which calendar to use. Do NOT ask the user which calendar or doctor — infer it from the conversation logic defined in your prompt. When calling check_availability or book_appointment, you MUST include the correct calendar_id based on your reasoning.\n\nScheduling flow:\n1. Determine the correct calendar based on conversation context and your prompt rules\n2. Call check_availability with the date AND the calendar_id\n3. Present the available slots to the user\n4. When the user confirms a slot, call book_appointment with date, time, name, and calendar_id`);
        } else {
          stableBlocks.push(`Today's date is ${todayDate} (${todayDay}). Always use the current year (${currentYear}) when interpreting user-mentioned dates and always output dates in YYYY-MM-DD format.\n\nYou have access to a scheduling system. When the user wants to book an appointment:\n1. First call check_availability with the requested date (YYYY-MM-DD, year ${currentYear}) to see available time slots\n2. Present the available slots to the user\n3. When the user confirms a slot, call book_appointment with the date, time, and the user's name`);
        }
      }

      // web-71c: reglas de la plataforma, al final y una sola vez (la misma función en los dos caminos)
      // web-76d: mismo armado que el worker: system estable + bloque por conversación.
      const { system: stableSystem, conversationSystem } = buildSystemParts({
        stableBlocks,
        contactPhone: PREVIEW_CONTACT_PHONE,
        // web-96: misma nota que el worker (el historial de la vista previa nunca trae mensajes de la app)
        conversationBlocks: [previewReferralContext, buildBusinessAppNoteBlock(history)],
      });
      fullSystemPrompt = stableSystem;
      const turnContext = buildTurnContext(turnBlocks);
      const sortedTools = sortToolDefinitions(llmTools);

      // LLM call
      const startTime = Date.now();
      const toolsCalledLog: string[] = [];
      const previewMedia: Array<{ type: string; url: string; caption?: string; valid: boolean; error?: string }> = [];
      // web-78: botones con enlace que el agente habría mandado (la pantalla "Probar" los dibuja)
      const previewLinkButtons: Array<{ url: string; text: string; body: string }> = [];
      let finalResponse = '';
      let totalTokens = 0;
      const llmUsage = emptyUsage();

      const previewContextWindow = Math.min(
        agentResult.contextWindowMessages,
        limitsForAgent(req.org!.plan, agentResult).contextWindowMessages
      );
      const fitted = fitMessagesToBudget(joinSystemParts(fullSystemPrompt, conversationSystem), sortedTools, [
        ...buildHistory(history, previewContextWindow),
        { role: 'user' as const, content: message.trim(), ...(turnContext ? { turnContext } : {}) },
      ]);
      if (fitted.dropped > 0) {
        console.warn(`[agents.preview] Input over token budget: dropped ${fitted.dropped} oldest history message(s)`);
      }
      const messages: ChatMessage[] = fitted.messages;

      let currentMessages = [...messages];
      const deliveredIntermediates: string[] = [];
      let toolTrace: TraceIteration[] = [];
      let sawEmptyShippingZones = false;
      // 8 en vez de 5: flujos multi-tool reales (ej. search_products -> get_product ->
      // varias capture_variable -> create_order) necesitaban mas de 5 rondas y se
      // cortaban dejando un texto interino como respuesta final. Mantener en sync
      // con `MAX_TOOL_ITERATIONS` en workers/message.worker.ts.
      const maxIter = MAX_TOOL_ITERATIONS;
      const planLimits = limitsForAgent(req.org!.plan, agentResult);
      const effectiveMaxTokens = Math.min(agentResult.maxTokens, planLimits.maxTokensPerResponse);

      // Dropi sales tools in preview create REAL Dropi orders (same as Mastershop's create_order in
      // preview): the user is testing end to end. There is no conversations row, so the scope is the
      // preview session (reset clears it) and orders are recorded with conversation_id/contact_id NULL.
      const dropiSales = dropiBinding
        ? buildDropiSalesContext({
            binding: dropiBinding,
            execute: mcpOAuth.executeMCPToolWithOAuth,
            agentId,
            organizationId: req.org!.id,
            scopeId: previewSessionId,
            conversationId: null,
            previewSessionId,
            contactId: null,
            channel: 'preview',
            waFrom: null,
            ipHash: null,
            humanVerified: false, // channel 'preview': the web verification does not apply
            // Confirmation rule: user turns already in the preview history + the one being processed,
            // received (this request) after the summary turn finished, saying yes.
            currentUserTurn: history.filter((h) => h.role === 'user').length + 1,
            currentMessageReceivedAt: receivedAt,
            lastBuyerMessage: message.trim(),
          })
        : null;

      // Preview executor: same contract as the worker's executeTool (always a string).
      const executePreviewTool = async (tc: ToolCall): Promise<string> => {
        toolsCalledLog.push(tc.name);
          if (dropiSales && isDropiSalesToolName(tc.name)) {
            return executeDropiSalesTool(tc.name, tc.arguments, dropiSales);
          }
          if (tc.name === 'capture_variable') {
            const name = String(tc.arguments['variable_name'] ?? '');
            const val = String(tc.arguments['variable_value'] ?? '');
            capturedVars[name] = val;
            return `Variable '${name}' captured: ${val}`;
          } else if (tc.name === 'check_availability') {
            const { getAvailableSlots, resolveCalendarIds, pickAllowedCalendarId } = await import('../services/calendar.service');
            const date = String(tc.arguments['date'] ?? '');

            // Same rule as the worker: only the calendars configured on the scheduling tool
            const schedulingTool = toolsResult.rows.find((t) => t.type === 'scheduling');
            const allowedCalendarIds = schedulingTool ? resolveCalendarIds(schedulingTool.config as Record<string, unknown>) : [];
            const choice = pickAllowedCalendarId(String(tc.arguments['calendar_id'] ?? ''), allowedCalendarIds);
            const calendarId = choice.ok ? choice.calendarId : '';

            let slotResult = 'No calendar configured for this agent.';
            if (!choice.ok && choice.reason === 'invalid') {
              slotResult = `The calendar_id provided is not valid for this agent. Valid calendar_id values: ${allowedCalendarIds.join(', ')}.`;
            } else if (calendarId && date) {
              try {
                const slots = await getAvailableSlots(req.org!.id, calendarId, date);
                slotResult = slots.length
                  ? `Available slots for ${date}: ${slots.map((s) => s.start).join(', ')}. Which time works best?`
                  : `No available slots for ${date}. Please try another date.`;
              } catch {
                slotResult = `Could not check availability for ${date}.`;
              }
            }
            return slotResult;
          } else if (tc.name === 'book_appointment') {
            const { createAppointment } = await import('../services/appointment.service');
            const { localTimeToUTC, resolveCalendarIds, pickAllowedCalendarId } = await import('../services/calendar.service');
            const date = String(tc.arguments['date'] ?? '');
            const time = String(tc.arguments['time'] ?? '');
            const personName = String(tc.arguments['name'] ?? 'Guest');

            // Same rule as the worker: only the calendars configured on the scheduling tool
            const schedulingTool = toolsResult.rows.find((t) => t.type === 'scheduling');
            const allowedCalendarIds = schedulingTool ? resolveCalendarIds(schedulingTool.config as Record<string, unknown>) : [];
            const choice = pickAllowedCalendarId(String(tc.arguments['calendar_id'] ?? ''), allowedCalendarIds);
            const calendarId = choice.ok ? choice.calendarId : '';

            let bookResult = 'Could not book appointment — missing information.';
            if (!choice.ok && choice.reason === 'invalid') {
              bookResult = `The calendar_id provided is not valid for this agent. Valid calendar_id values: ${allowedCalendarIds.join(', ')}.`;
            } else if (calendarId && date && time) {
              try {
                const calResult = await query<{ slot_duration: number; timezone: string }>(
                  'SELECT slot_duration, timezone FROM calendars WHERE id = $1 AND organization_id = $2',
                  [calendarId, req.org!.id]
                );
                const slotDuration = calResult.rows[0]?.slot_duration ?? 30;
                const calTz = calResult.rows[0]?.timezone || 'UTC';
                const startUTC = localTimeToUTC(date, time, calTz);
                const startTime = startUTC.toISOString();
                const endTime = new Date(startUTC.getTime() + slotDuration * 60000).toISOString();
                await createAppointment(req.org!.id, {
                  calendarId,
                  contactId: null,
                  agentId,
                  title: `Appointment — ${personName}`,
                  startTime,
                  endTime,
                });
                bookResult = `Appointment confirmed for ${date} at ${time} for ${personName}.`;
              } catch (err) {
                bookResult = `Could not book appointment: ${(err as Error).message}`;
              }
            }
            return bookResult;
          } else if (tc.name === 'request_human_handoff') {
            // Simulated: nothing is sent, stored or notified.
            return '[Preview] The handoff button would be sent. The customer must TAP the button to start the chat with the team; nobody will contact them on their own. Write ONE short sentence in the customer\'s language reminding them to tap the button from the previous message; do not say where the button is (never above or below). Do not promise a callback or that someone will reach out, do not repeat the link, and do not offer the handoff again.';
          } else if (tc.name === linkButtonToolDef.name) {
            if (!previewLinkTool) return 'Error: buttons are not enabled for this agent. Answer normally, without a button.';
            const prepared = prepareLinkButton(tc.arguments, previewLinkTool.config);
            if (!prepared.ok) return prepared.message;
            previewLinkButtons.push({ url: prepared.url, text: prepared.text, body: prepared.body });
            return '[Preview] The message with the button would be sent. Do not repeat its text or the link; continue with at most ONE short sentence (or a short question) in the customer\'s language. Do not say where the button is.';
          } else if (tc.name === 'send_media') {
            // In preview mode: validate URL but do NOT actually send to WhatsApp/widget.
            const mediaType = String(tc.arguments['type'] ?? 'image');
            const mediaUrl = String(tc.arguments['url'] ?? '');
            const mediaCaption = tc.arguments['caption'] ? String(tc.arguments['caption']) : undefined;

            let previewResult: string;
            let mediaValid = false;
            let mediaError: string | undefined;

            if (!mediaUrl) {
              previewResult = '[Preview] send_media: URL is required.';
              mediaError = 'URL is required';
            } else {
              try {
                const validation = await validateMediaUrl(
                  mediaUrl,
                  mediaType as 'image' | 'video' | 'document'
                );
                if (validation.valid) {
                  mediaValid = true;
                  previewResult = `[Preview] Media (${mediaType}) would be sent successfully. Caption: "${mediaCaption ?? '(none)'}"`;
                } else {
                  mediaError = validation.error ?? validation.errorCode ?? 'Invalid URL';
                  previewResult = `[Preview] Could not send media: ${mediaError}`;
                }
              } catch {
                mediaError = 'URL validation failed';
                previewResult = `[Preview] Could not send media: ${mediaError}`;
              }
            }

            previewMedia.push({
              type: mediaType,
              url: mediaUrl,
              caption: mediaCaption,
              valid: mediaValid,
              error: mediaError,
            });

            return previewResult;
          } else if (tc.name.startsWith('mcp_') && mcpToolMap[tc.name]) {
            // MCP tool — executes against the real server (e.g. create_order
            // creates a real Mastershop order). Acceptable in preview because
            // the user is testing E2E. Reset clears the session/cart.
            const { serverUrl, originalToolName, transport, extraHeaders, oauth: mcpOauthCtx } = mcpToolMap[tc.name];
            try {
              const result = await mcpOAuth.executeMCPToolWithOAuth(serverUrl, originalToolName, tc.arguments, transport, extraHeaders, mcpOauthCtx);
              if (isEmptyShippingZonesResult(tc.name, result.content)) {
                sawEmptyShippingZones = true;
              }
              return pruneCatalogResult(result.content);
            } catch (err) {
              return `MCP tool execution failed: ${(err as Error).message}`;
            }
          } else {
            // Check if this is an email_notification tool
            const emailNotifTool = toolsResult.rows.find(
              (t) =>
                t.type === 'email_notification' &&
                t.name.replace(/\s+/g, '_').toLowerCase() === tc.name
            );

            if (emailNotifTool) {
              // In preview mode: validate parameters but do NOT actually send the email
              const cfg = emailNotifTool.config as unknown as EmailNotificationToolConfig;
              const missingParams: string[] = [];
              for (const p of cfg.parameters || []) {
                if (
                  p.required &&
                  (tc.arguments[p.name] === undefined ||
                    tc.arguments[p.name] === null ||
                    tc.arguments[p.name] === '')
                ) {
                  missingParams.push(p.name);
                }
              }

              if (missingParams.length > 0) {
                return `[Preview] Missing required parameters: ${missingParams.join(', ')}`;
              } else {
                return `[Preview] Email notification would be sent to ${cfg.recipientEmail}. Subject: "${cfg.subject}". Parameters captured: ${JSON.stringify(tc.arguments)}`;
              }
            } else {
              const toolDef = toolsResult.rows.find(
                (t) => t.name.replace(/\s+/g, '_').toLowerCase() === tc.name
              );
              if (toolDef) {
                const { schema, values } = await loadAgentConfigForDeepInject(agentId);
                const resolvedConfig = injectConfigVariablesDeep(
                  revealCustomFunctionConfig(toolDef.config),
                  schema,
                  values
                );
                console.log(`[agents.preview] Custom function "${tc.name}" — config resolved`);
                const result = await executeCustomFunction(
                  resolvedConfig as unknown as Parameters<typeof executeCustomFunction>[0],
                  tc.arguments
                );
                return result;
              }
            }
          }
        return `Unknown tool: ${tc.name}`;
      };

      try {
      const loop = await runToolLoop({
        messages,
        maxIterations: maxIter,
        callLLM: (msgs) =>
          chat({
            provider: agentResult.llmProvider as 'openai' | 'anthropic' | 'openrouter',
            model: agentResult.llmModel,
            system: fullSystemPrompt,
            conversationSystem,
            cacheSystem: true,
            messages: msgs,
            tools: sortedTools.length > 0 ? sortedTools : undefined,
            temperature: agentResult.temperature,
            maxTokens: effectiveMaxTokens,
          }),
        executeTool: executePreviewTool,
        // Preview: delivered in the response (before the media/final), no channel to send to.
        onIntermediateText: async (text) => {
          deliveredIntermediates.push(text);
        },
        // Preview: recover leaked captures into capturedVars (no DB writes in preview).
        onLeakedCaptures: async (captures) => {
          for (const ec of captures) {
            capturedVars[ec.variableName] = ec.variableValue;
            toolsCalledLog.push(`capture_variable[recovered]`);
          }
        },
      });
      finalResponse = loop.finalResponse;
      totalTokens = loop.totalTokens;
      Object.assign(llmUsage, loop.usage);
      currentMessages = loop.messages;
      toolTrace = loop.trace;
      if (
        finalResponse.replace(/[\s\p{P}]/gu, '').length < 5 &&
        deliveredIntermediates.length > 0
      ) {
        finalResponse = deliveredIntermediates.pop()!;
      }
      } catch (err) {
        // Retry once without tools — replica worker pattern (hotfix #57-60)
        console.error('[agents.preview] LLM failed in loop, retrying:', (err as Error).message);
        try {
          const retryResponse = await chat({
            provider: agentResult.llmProvider as 'openai' | 'anthropic' | 'openrouter',
            model: agentResult.llmModel,
            system: fullSystemPrompt,
            conversationSystem,
            cacheSystem: true,
            messages,
            temperature: agentResult.temperature,
            maxTokens: effectiveMaxTokens,
          });
          finalResponse = stripAndExtractToolCallArtifacts(retryResponse.content).cleaned;
          totalTokens = retryResponse.usage.totalTokens;
          Object.assign(llmUsage, addUsage(emptyUsage(), retryResponse.usage));
        } catch (retryErr) {
          console.error('[agents.preview] LLM failed after retry:', (retryErr as Error).message);
          // web-76b: la vista previa usa siempre la clave de la plataforma
          void reportLlmProviderFailure({
            provider: agentResult.llmProvider as 'openai' | 'anthropic' | 'openrouter',
            err: retryErr,
            byoKey: false,
          });
          throw retryErr;
        }
      }

      // Guard against invented shipping costs when check_shipping_zones returned
      // zones: [] — same code-level backstop as the worker (prompt rules alone
      // weren't reliable enough in production testing).
      if (sawEmptyShippingZones && mentionsShippingCost(finalResponse)) {
        console.warn(`[shipping-guard] Corrected invented shipping cost in preview for agent ${agentId}`);
        try {
          finalResponse = await correctShippingHallucination(
            agentResult.llmProvider as 'openai' | 'anthropic' | 'openrouter',
            agentResult.llmModel,
            currentMessages,
            finalResponse
          );
        } catch (err) {
          console.error('[shipping-guard] Correction call failed in preview, keeping original response:', err);
        }
      }

      // Guard against minimal/empty responses — replica worker pattern (hotfix #94)
      const isMinimalResponse = (text: string): boolean => {
        const stripped = text.replace(/[\s\p{P}]/gu, '');
        return stripped.length < 5;
      };

      if (isMinimalResponse(finalResponse)) {
        console.warn(`[agents.preview] Minimal LLM response detected (length=${finalResponse.length}) — retrying`);
        try {
          const retryResponse = await chat({
            provider: agentResult.llmProvider as 'openai' | 'anthropic' | 'openrouter',
            model: agentResult.llmModel,
            system: fullSystemPrompt,
            conversationSystem,
            cacheSystem: true,
            messages,
            temperature: agentResult.temperature,
            maxTokens: effectiveMaxTokens,
          });
          if (!isMinimalResponse(retryResponse.content)) {
            finalResponse = stripAndExtractToolCallArtifacts(retryResponse.content).cleaned;
            totalTokens += retryResponse.usage.totalTokens;
            addUsage(llmUsage, retryResponse.usage);
          } else {
            console.warn(`[agents.preview] Retry also returned minimal response (length=${retryResponse.content.length})`);
            finalResponse = 'Disculpa, no pude procesar tu mensaje. ¿Podrías repetirlo?';
          }
        } catch (retryErr) {
          console.error('[agents.preview] Retry for minimal response failed:', (retryErr as Error).message);
          finalResponse = 'Disculpa, no pude procesar tu mensaje. ¿Podrías repetirlo?';
        }
      }

      // Dropi: same summary guarantee as the worker (fixed line when the reply omits the total).
      const dropiSummaryLine = dropiSummaryFallback(dropiSales, [...deliveredIntermediates, finalResponse]);
      if (dropiSummaryLine) {
        finalResponse = finalResponse.trim() ? `${finalResponse}\n\n${dropiSummaryLine}` : dropiSummaryLine;
      }

      // Persist updated history
      const updatedHistory = [
        ...history,
        { role: 'user' as const, content: message.trim() },
        // Same shape as the worker: intermediate rows (text sent before tools) + final row with toolTrace.
        ...deliveredIntermediates.map((text) => ({
          role: 'assistant' as const,
          content: text,
          metadata: { intermediate: true } as Record<string, unknown>,
        })),
        {
          role: 'assistant' as const,
          content: finalResponse,
          metadata: (toolTrace.length > 0 ? { toolTrace } : undefined) as Record<string, unknown> | undefined,
        },
      ];
      await redis.set(previewKey, JSON.stringify(updatedHistory), 'EX', TTL);
      await markDropiSummaryDelivered(dropiSales);
      await redis.set(previewVarsKey, JSON.stringify(capturedVars), 'EX', TTL);
      // The MCP session id must live exactly as long as the history: renew it every turn
      // (it used to expire 30 min after creation while the history stayed alive, so the MCP
      // cart was lost mid-conversation). set (not expire) so it is recreated if it lapsed mid-turn.
      await redis.set(previewSessionKey, previewSessionId, 'EX', TTL);

      const latencyMs = Date.now() - startTime;

      res.json({
        message: finalResponse,
        // Text the model wrote before running tools; shown before the media/final message.
        intermediateMessages: deliveredIntermediates,
        metadata: {
          tokensUsed: totalTokens,
          inputTokens: llmUsage.inputTokens,
          outputTokens: llmUsage.outputTokens,
          cacheReadTokens: llmUsage.cacheReadTokens,
          cacheWriteTokens: llmUsage.cacheWriteTokens,
          cacheWrite5mTokens: llmUsage.cacheWrite5mTokens,
          cacheWrite1hTokens: llmUsage.cacheWrite1hTokens,
          costUsd: llmUsage.costUsd,
          toolsCalled: toolsCalledLog,
          capturedVariables: capturedVars,
          previewMedia,
          previewLinkButtons,
          latencyMs,
          model: agentResult.llmModel,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/agents/:id/preview/reset
router.post(
  '/:id/preview/reset',
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      const { redis } = await import('../config/redis');
      const previewKey = `preview:${agentId}:${req.user!.userId}`;
      const previewSessionKey = `preview-session:${agentId}:${req.user!.userId}`;
      // Clear both: history AND the MCP session UUID (so the next message
      // starts a fresh session/cart on any connected MCP).
      await Promise.all([
        redis.del(previewKey).catch(() => {}),
        redis.del(previewSessionKey).catch(() => {}),
        redis.del(`preview-vars:${agentId}:${req.user!.userId}`).catch(() => {}),
      ]);
      res.json({ message: 'Preview history cleared' });
    } catch (err) {
      next(err);
    }
  }
);

// ── PATCH /api/agents/:id/inbox-pause (web-45) ─────────────────────────────
// Pausar el agente en la Bandeja: no responde y todo lo nuevo pasa a "Necesitan a alguien". Owner y
// admin, desde Starter. No toca `status` (sigue publicado).
router.patch(
  '/:id/inbox-pause',
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const role = req.user!.role;
      if (role !== 'owner' && role !== 'admin') {
        throw new AppError(403, 'Only an owner or an admin can pause an agent', 'FORBIDDEN');
      }
      const agentId = String(req.params['id']);
      if (!(await agentLimits(req, agentId)).humanTakeover) {
        throw new AppError(403, 'Pausing an agent requires the Starter plan or higher', 'PLAN_LIMIT');
      }
      const paused = z.object({ paused: z.boolean() }).strict().parse(req.body).paused;
      const r = await query<{ inbox_paused_at: string | null; inbox_paused_by_name: string | null }>(
        `WITH upd AS (
           UPDATE agents
           SET inbox_paused_at = CASE WHEN $3 THEN COALESCE(inbox_paused_at, NOW()) ELSE NULL END,
               inbox_paused_by = CASE WHEN $3 THEN COALESCE(inbox_paused_by, $4::uuid) ELSE NULL END
           WHERE id = $1 AND organization_id = $2
           RETURNING inbox_paused_at, inbox_paused_by
         )
         SELECT upd.inbox_paused_at, u.name AS inbox_paused_by_name FROM upd LEFT JOIN users u ON u.id = upd.inbox_paused_by`,
        [agentId, req.org!.id, paused, req.user!.userId]
      );
      const row = r.rows[0];
      if (!row) throw new AppError(404, 'Agent not found', 'AGENT_NOT_FOUND');
      // web-98: pausar el agente cancela el seguimiento proactivo pendiente de sus conversaciones
      if (paused) await cancelAgentFollowups(agentId, 'agent_paused');
      const payload = { agentId, inboxPausedAt: row.inbox_paused_at, inboxPausedByName: row.inbox_paused_by_name };
      try {
        getIO().to(`org:${req.org!.id}`).emit('agent:update', payload);
      } catch {
        // WebSocket not initialized (tests)
      }
      res.json(payload);
    } catch (err) {
      next(err);
    }
  }
);

// ── GET/PUT /api/agents/:id/proactive (web-98) ─────────────────────────────
// Seguimiento proactivo del agente. Owner y admin (AGENT_ADMIN_ROLES); Pro, Enterprise y el agente demo de
// socios. El interruptor global (Admin › Ajustes, proactive_followups_enabled) no bloquea guardar: solo que algo se envíe.
async function proactiveRow(req: Request, agentId: string): Promise<{ proactive_config: unknown }> {
  const r = await query<{ proactive_config: unknown }>('SELECT proactive_config FROM agents WHERE id = $1 AND organization_id = $2', [
    agentId,
    req.org!.id,
  ]);
  if (!r.rows[0]) throw new AppError(404, 'Agent not found', 'AGENT_NOT_FOUND');
  return r.rows[0];
}

router.get(
  '/:id/proactive',
  validateUUID('id'),
  requireRole(...AGENT_ADMIN_ROLES),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      const row = await proactiveRow(req, agentId);
      const extra = await query<{ timezone: string | null; whatsapp_connected: boolean }>(
        `SELECT o.settings->>'timezone' AS timezone,
                (COALESCE(a.whatsapp_config->>'waba_id', '') <> '' AND COALESCE(a.whatsapp_config->>'connected', 'true') <> 'false') AS whatsapp_connected
         FROM agents a JOIN organizations o ON o.id = a.organization_id WHERE a.id = $1`,
        [agentId]
      );
      res.json({
        config: normalizeProactiveConfig(row.proactive_config),
        planAllows: (await agentLimits(req, agentId)).proactiveFollowups,
        globalEnabled: await isProactiveFollowupsEnabled(),
        // web-99: la zona de la organización (horario silencioso) y si el tercer intento aplica (WhatsApp)
        timezone: (await getOrgTimezone(req.org!.id)) ?? extra.rows[0]?.timezone ?? DEFAULT_PROACTIVE_TIMEZONE,
        whatsappConnected: extra.rows[0]?.whatsapp_connected ?? false,
        // web-99b: los tiempos recomendados por objetivo (Admin o código) y los que usa este agente
        presets: await getAdminPresets(),
        cadence: await getCadenceForAgent(normalizeProactiveConfig(row.proactive_config)),
      });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/:id/proactive',
  validateUUID('id'),
  requireRole(...AGENT_ADMIN_ROLES),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      await proactiveRow(req, agentId);
      if (!(await agentLimits(req, agentId)).proactiveFollowups) {
        throw new AppError(403, 'Proactive follow-ups require the Pro plan or higher', 'PLAN_LIMIT');
      }
      const parsed = proactiveConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message ?? 'Invalid proactive config', 'VALIDATION_ERROR');
      }
      // web-99b: tiempos personalizados, validados con la misma regla de la UI, Admin y el motor
      const mode = parsed.data.cadence_mode ?? 'preset';
      if (mode === 'custom' || parsed.data.custom_cadence !== undefined) {
        const errors = parsed.data.custom_cadence == null && mode !== 'custom' ? [] : validateCadence(parsed.data.custom_cadence);
        if (errors.length) throw new AppError(400, 'Invalid follow-up timing', 'INVALID_CADENCE', { errors });
      }
      const previous = normalizeProactiveConfig((await proactiveRow(req, agentId)).proactive_config);
      const config = normalizeProactiveConfig({ ...parsed.data, preset: parsed.data.preset ?? parsed.data.objective });
      await query('UPDATE agents SET proactive_config = $3::jsonb, updated_at = NOW() WHERE id = $1 AND organization_id = $2', [
        agentId,
        req.org!.id,
        JSON.stringify(config),
      ]);
      if (!config.enabled) await cancelAgentFollowups(agentId, 'disabled');
      else if (
        JSON.stringify(await getCadenceForAgent(previous)) !== JSON.stringify(await getCadenceForAgent(config)) ||
        JSON.stringify(previous.quiet_hours) !== JSON.stringify(config.quiet_hours)
      ) {
        // web-99b: los intentos ya programados toman los tiempos nuevos (nunca a menos de 15 min de ahora)
        await rescheduleFollowups([agentId]);
      }
      res.json({
        config,
        planAllows: true,
        globalEnabled: await isProactiveFollowupsEnabled(),
        presets: await getAdminPresets(),
        cadence: await getCadenceForAgent(config),
      });
    } catch (err) {
      next(err);
    }
  }
);

// ── Pestaña "Seguimiento proactivo" (web-99) ────────────────────────────────
// Las mismas reglas que GET/PUT /proactive: owner y admin, y el plan tiene que permitirlo.
async function requireProactivePlan(req: Request, agentId: string): Promise<{ system_prompt: string }> {
  const r = await query<{ system_prompt: string }>('SELECT system_prompt FROM agents WHERE id = $1 AND organization_id = $2', [agentId, req.org!.id]);
  if (!r.rows[0]) throw new AppError(404, 'Agent not found', 'AGENT_NOT_FOUND');
  if (!(await agentLimits(req, agentId)).proactiveFollowups) {
    throw new AppError(403, 'Proactive follow-ups require the Pro plan or higher', 'PLAN_LIMIT');
  }
  return r.rows[0];
}

/** Como mucho `max` llamadas a la IA por hora y agente (sugerir y simular). Si Redis falla, no bloquea. */
async function proactiveAiQuota(agentId: string, kind: string, max: number): Promise<void> {
  const key = `proactive:${kind}:${agentId}:${Math.floor(Date.now() / 3_600_000)}`;
  try {
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 3600);
    if (n > max) throw new AppError(429, 'Too many requests, try again later', 'RATE_LIMITED');
  } catch (err) {
    if (err instanceof AppError) throw err;
  }
}

router.post(
  '/:id/proactive/suggest-objective',
  validateUUID('id'),
  requireRole(...AGENT_ADMIN_ROLES),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      const agent = await requireProactivePlan(req, agentId);
      if (!agent.system_prompt?.trim()) throw new AppError(400, 'The agent has no prompt yet', 'EMPTY_PROMPT');
      await proactiveAiQuota(agentId, 'suggest', 20);
      const lang = await query<{ language: string | null }>('SELECT language FROM users WHERE id = $1', [req.user!.userId]);
      const suggestion = await suggestObjective(agent.system_prompt, lang.rows[0]?.language === 'en' ? 'en' : 'es');
      if (!suggestion) throw new AppError(502, 'Could not suggest an objective', 'SUGGESTION_FAILED');
      res.json(suggestion);
    } catch (err) {
      next(err);
    }
  }
);

// Las últimas 10 conversaciones del agente (para el simulador)
router.get(
  '/:id/proactive/conversations',
  validateUUID('id'),
  requireRole(...AGENT_ADMIN_ROLES),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      await requireProactivePlan(req, agentId);
      const r = await query<{ id: string; channel: string; status: string; contact_name: string | null; contact_phone: string | null; last_message_at: string | null }>(
        `SELECT c.id, c.channel, c.status, ct.name AS contact_name, ct.phone AS contact_phone, c.last_message_at
         FROM conversations c LEFT JOIN contacts ct ON ct.id = c.contact_id
         WHERE c.agent_id = $1 AND c.organization_id = $2 AND c.channel <> 'email'
         ORDER BY c.last_message_at DESC NULLS LAST LIMIT 10`,
        [agentId, req.org!.id]
      );
      res.json({
        conversations: r.rows.map((c) => ({
          id: c.id,
          channel: c.channel,
          status: c.status,
          contactName: c.contact_name ?? c.contact_phone ?? null,
          lastMessageAt: c.last_message_at,
        })),
      });
    } catch (err) {
      next(err);
    }
  }
);

// "Simular seguimiento": el mismo servicio de decisión que el worker, sin enviar ni guardar nada
router.post(
  '/:id/proactive/simulate',
  validateUUID('id'),
  requireRole(...AGENT_ADMIN_ROLES),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      await requireProactivePlan(req, agentId);
      const conversationId = typeof req.body?.conversationId === 'string' ? req.body.conversationId : '';
      if (!/^[0-9a-f-]{36}$/i.test(conversationId)) throw new AppError(400, 'conversationId is required', 'VALIDATION_ERROR');
      const own = await query('SELECT 1 FROM conversations WHERE id = $1 AND agent_id = $2 AND organization_id = $3', [
        conversationId,
        agentId,
        req.org!.id,
      ]);
      if (!own.rows.length) throw new AppError(404, 'Conversation not found', 'NOT_FOUND');
      await proactiveAiQuota(agentId, 'simulate', 30);
      res.json(await simulateFollowup(req.org!.id, conversationId));
    } catch (err) {
      next(err);
    }
  }
);

// Métricas de los últimos 30 días
router.get(
  '/:id/proactive/metrics',
  validateUUID('id'),
  requireRole(...AGENT_ADMIN_ROLES),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agentId = String(req.params['id']);
      await requireProactivePlan(req, agentId);
      res.json(await proactiveMetrics(req.org!.id, agentId));
    } catch (err) {
      next(err);
    }
  }
);

export default router;
