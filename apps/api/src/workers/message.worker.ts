import { Worker, Job } from 'bullmq';
import { createBullConnection } from '../config/queues';
import { query } from '../config/database';
import { contactPhoneFromConversation, getMinimumPlanForChannel, limitsForAgent, resolveAgentLlmModel } from '@gensmart/shared';
import { chat, ChatMessage, ToolCall, type ContentPart, supportsVision } from '../services/llm.service';
import { checkAiCostAlert } from '../services/ai-cost.service';
import {
  buildSystemParts,
  joinSystemParts,
  buildTurnContext,
  sortToolDefinitions,
  fitMessagesToBudget,
  resizeImageForLlm,
} from '../services/prompt-assembly.service';
import { emptyUsage, addUsage } from '../services/tool-loop.service';
import { reportLlmProviderFailure } from '../services/llm-provider-alert.service';
import { earliestReceipt, flushBuffer, type BufferItem } from '../services/message-buffer.service';
import { PENDING_REPLY_BLOCKED_SQL, PENDING_USER_MESSAGES_SQL } from '../services/coexistence-echo.service';
import { incrementDemoMessages, incrementMessages, incrementWhatsAppMessages } from '../services/usage.service';
import { replyGate, SQL_REPLY_GATE_ORG, SQL_REPLY_GATE_PROVIDER } from '../services/reply-gate';
import {
  buildVariableCaptureInstructions,
  AgentVariable,
  extractedCapturesToToolCalls,
} from '../services/variable-capture.service';
import {
  runToolLoop,
  buildHistory,
  buildCapturedValuesBlock,
  buildBusinessAppNoteBlock,
  MAX_TOOL_ITERATIONS,
  type TraceIteration,
} from '../services/tool-loop.service';
import { queryKnowledgeBase, hasKnowledgeBase } from '../services/rag.service';
import { dropiSummaryFallback, markDropiSummaryDelivered } from '../services/dropi-sales/tools';
import {
  allowedCalendarIdsOf,
  buildAgentToolset,
  dropiIdentityOf,
  emitRestrictedTools,
  executeAgentTool,
  type AgentToolContext,
  type AgentToolRow,
  type AgentToolset,
} from '../services/agent-tools.service';
import { redis } from '../config/redis';
import { getIO } from '../config/websocket';
import { sendToChannel } from '../services/channel-send.service';
import { onAgentReplied, proactiveOptOutNote } from '../services/proactive-followup.service';
import {
  RESCHEDULE_TOOL,
  appointmentTurn,
  executeReschedule,
  registerReminderReply,
  rescheduleAppointmentToolDef,
} from '../services/appointment-replies.service';
import { CONFIRMED_REPLY } from '../services/appointment-reminder-text';
import {
  buildHumanHandoffPromptBlock,
  resolveKnownCustomerName,
} from '../services/human-handoff.service';
import { resolveHandoffConfig } from '@gensmart/shared';
import { conversationMatchesJob } from '../services/job-guards';
import { localTimeToUTC, pickAllowedCalendarId } from '../services/calendar.service';
import {
  renderSystemPromptWithConfig,
  buildAdReferralContext,
  type CTWAReferral,
} from '../services/agent-config.service';
import { createAppointment } from '../services/appointment.service';
import {
  BOOKING_LIMITS,
  bookingCalendarKey,
  bookingConversationKey,
  confirmationEmailKey,
  isOverLimit,
} from '../utils/booking-limits';
import { stripAndExtractToolCallArtifacts } from '../utils/text';
import { HANDOFF_ACTIVE_SQL } from '../services/inbox-query.service';
import { getOrgTimezone, markHandoffRequested } from '../services/conversation-events.service';
import { getInboxSettings } from '../services/inbox-settings.service';
import { buildOutOfHoursPromptBlock } from '../services/inbox-hours.service';
import { recordSendOutcome, type SendOutcome } from '../services/whatsapp-delivery.service';
import { mentionsShippingCost, correctShippingHallucination, isEmptyShippingZonesResult } from '../services/shipping-guard.service';


interface MessageJobData {
  conversationId: string;
  agentId: string;
  organizationId: string;
  /**
   * web-96 (coexistencia): responder mensajes del cliente que ya están guardados (llegaron mientras el dueño
   * respondía desde el celular). Lo encola el job `human-idle-{conversación}`; el resto del flujo es el mismo.
   */
  pendingReply?: { messageIds: string[] };
}

interface AgentRow {
  id: string;
  organization_id: string;
  name: string;
  system_prompt: string;
  llm_provider: string;
  llm_model: string;
  temperature: string;
  max_tokens: number;
  context_window_messages: number;
  message_buffer_seconds: number;
  variables: AgentVariable[];
  status: string;
  published_at: string | null;
  handoff_config: unknown;
}

interface ConversationRow {
  id: string;
  agent_id: string;
  organization_id: string;
  contact_id: string | null;
  channel: string;
  status: string;
  captured_variables: Record<string, unknown>;
  message_count: number;
  channel_metadata: Record<string, unknown> | null;
  /** web-96: el dueño respondió desde la app WhatsApp Business (coexistencia) y el agente calla hasta esta hora. */
  human_active_until: string | Date | null;
}

interface MessageRow {
  id: string;
  role: string;
  content: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

interface OrgRow {
  plan: string;
  is_suspended: boolean;
  byo_openai_key_encrypted: string | null;
  byo_anthropic_key_encrypted: string | null;
}

// 8 en vez de 5: flujos multi-tool reales (ej. search_products -> get_product ->
// varias capture_variable -> create_order) necesitaban mas de 5 rondas y se
// cortaban dejando un texto interino como respuesta final. Mantener en sync
// con `maxIter` en routes/agents.ts (ruta de preview).

async function processMessage(job: Job<MessageJobData>): Promise<void> {
  const { conversationId, agentId, organizationId } = job.data;
  const pendingReply = job.data.pendingReply ?? null;

  // Step 1: Flush buffer atomically. web-96: in pendingReply mode the items come from the saved messages
  // that are still unanswered (the Redis buffer is not touched).
  const pending = pendingReply ? await loadPendingReply(conversationId, pendingReply.messageIds) : null;
  const bufferedItems = pending ? pending.items : await flushBuffer(conversationId);
  if (!bufferedItems.length) {
    console.log(`[msg-worker] No messages in buffer for ${conversationId}`);
    return;
  }

  // Separate text items and image items
  const textItems = bufferedItems.filter((item) => item.type === 'text');
  const imageItems = bufferedItems.filter((item) => item.type === 'image');
  const hasVoiceTranscription = textItems.some(
    (item) => item.mimeType === 'audio/voice-transcription'
  );

  // Plain text version (for DB storage + display + non-vision fallback)
  const textParts: string[] = [];
  for (const item of textItems) {
    if (item.content) textParts.push(item.content);
  }
  for (const item of imageItems) {
    if (item.content) textParts.push(item.content); // image captions
  }
  const userMessageText = textParts.join('\n') || '[Image]';

  // Step 2: Fetch conversation
  const convResult = await query<ConversationRow>(
    'SELECT id, agent_id, organization_id, contact_id, channel, status, captured_variables, message_count, channel_metadata, human_active_until FROM conversations WHERE id = $1',
    [conversationId]
  );
  const conv = convResult.rows[0];
  if (!conv) {
    console.error(`[msg-worker] Conversation not found: ${conversationId}`);
    return;
  }
  if (!conversationMatchesJob(conv, agentId, organizationId)) {
    console.error(
      `[msg-worker] Job ids do not match the conversation, skipping: conversation=${conversationId} job agent=${agentId} job org=${organizationId}`
    );
    return;
  }

  // web-104: ¿es la respuesta a un recordatorio de cita? Se guarda ya (confirmada, o pidió cambiarla), aunque
  // después nadie conteste: agente en pausa, una persona con la conversación, límite del plan…
  const reminderReply =
    conv.channel === 'web'
      ? null
      : await registerReminderReply(conversationId, userMessageText, bufferedItems.find((i) => i.replyTo)?.replyTo ?? null);

  // web-62: save the buffered user message without answering (no LLM, no usage, nothing sent to the
  // channel), with the same socket events so it shows up live in the Bandeja. Used by step 3 (human
  // takeover / agent paused) and by step 4 (suspended org / message limit reached). The buffer was
  // flushed atomically in step 1, so a retried job finds it empty and never saves it twice.
  // web-96: in pendingReply mode the user messages are already saved: nothing to save again.
  // receivedAt: saved with its receipt time (not NOW()) only while the owner is active in the WhatsApp
  // Business app, so the expiry compares it correctly with the owner's echoes (Meta timestamps).
  const saveUserMessageWithoutReply = async (receivedAt: Date | null = null): Promise<void> => {
    if (pending) return;
    const takeoverUserMeta: Record<string, unknown> = {};
    if (imageItems.length > 0) {
      takeoverUserMeta['hasImages'] = true;
      takeoverUserMeta['imageCount'] = imageItems.length;
      takeoverUserMeta['images'] = imageItems.map((img) => ({
        mimeType: img.mimeType,
        data: img.data,
        hasCaption: !!img.content,
      }));
    }

    const msgResult = await query<{ id: string; created_at: string }>(
      `INSERT INTO messages (conversation_id, role, content, metadata, created_at)
       VALUES ($1, 'user', $2, $3, COALESCE($4::timestamptz, NOW()))
       RETURNING id, created_at`,
      [conversationId, userMessageText, JSON.stringify(takeoverUserMeta), receivedAt ? receivedAt.toISOString() : null]
    );

    await query(
      `UPDATE conversations SET last_message_at = NOW(), message_count = message_count + $1, updated_at = NOW() WHERE id = $2`,
      [bufferedItems.length, conversationId]
    );

    try {
      const io = getIO();
      const takoverMsg = [{
        id: msgResult.rows[0]!.id,
        role: 'user',
        content: userMessageText,
        metadata: takeoverUserMeta,
        createdAt: msgResult.rows[0]!.created_at,
      }];
      io.to(`org:${organizationId}`).emit('message:new', { conversationId, messages: takoverMsg });
      io.to(`conv:${conversationId}`).emit('message:new', { conversationId, messages: takoverMsg });
      io.to(`org:${organizationId}`).emit('conversation:update', {
        conversationId,
        lastMessage: userMessageText.slice(0, 100),
        updatedAt: new Date().toISOString(),
      });
    } catch {
      // WebSocket might not be initialized
    }
  };

  // Step 3: If human takeover — save user message + notify dashboard, skip LLM.
  // Bandeja (web-45): an agent paused in the inbox takes the same path (no LLM, no tools, no usage, no
  // scoring) and leaves a help request so the conversation shows up in "Needs someone".
  const pausedResult = await query<{ inbox_paused_at: string | null }>('SELECT inbox_paused_at FROM agents WHERE id = $1', [
    conv.agent_id,
  ]);
  const agentPaused = !!pausedResult.rows[0]?.inbox_paused_at && conv.status !== 'human_takeover';

  // web-96 (coexistencia): the owner is answering from the WhatsApp Business app → save, no LLM, no usage and
  // no help request (the owner is already attending). Only coexistence agents ever set human_active_until.
  const ownerActive = !!conv.human_active_until && new Date(conv.human_active_until).getTime() > Date.now();
  if (ownerActive && conv.status !== 'human_takeover' && !agentPaused) {
    console.log(`[msg-worker] Owner active in the WhatsApp Business app — saving user message, skipping LLM`);
    await saveUserMessageWithoutReply(earliestReceipt(bufferedItems));
    return;
  }
  // web-96: pending replies also stop when the conversation was closed, snoozed or handed off meanwhile
  if (pending) {
    const blocked = await query<{ blocked: boolean }>(
      `SELECT ${PENDING_REPLY_BLOCKED_SQL} AS blocked FROM conversations c JOIN agents a ON a.id = c.agent_id WHERE c.id = $1`,
      [conversationId]
    );
    if (blocked.rows[0]?.blocked !== false) {
      console.log(`[msg-worker] Pending reply skipped for ${conversationId}: conversation no longer waits for the agent`);
      return;
    }
  }
  if (conv.status === 'human_takeover' || agentPaused) {
    console.log(
      agentPaused
        ? `[msg-worker] Agent paused in the inbox — saving user message, skipping LLM`
        : `[msg-worker] Human takeover — saving user message, skipping LLM`
    );

    await saveUserMessageWithoutReply();

    if (agentPaused) {
      try {
        const active = await query<{ active: boolean }>(
          `SELECT ${HANDOFF_ACTIVE_SQL} AS active FROM conversations c LEFT JOIN agents a ON a.id = c.agent_id WHERE c.id = $1`,
          [conversationId]
        );
        if (!active.rows[0]?.active) {
          await markHandoffRequested(conversationId, { organizationId, reason: 'agent_paused' });
        }
      } catch (err) {
        console.error('[msg-worker] Failed to mark help request for paused agent:', (err as Error).message);
      }
    }

    return;
  }

  // Step 4: Fetch org plan and check usage limit
  const orgResult = await query<OrgRow>(SQL_REPLY_GATE_ORG, [organizationId]);
  const org = orgResult.rows[0];
  const plan = org?.plan ?? 'solo';

  // web-59: the BYO key only covers its own provider — read the agent's provider (Step 5 still
  // loads the full agent). web-62: suspension and the usage limit are decided by replyGate, the same
  // rule POST /api/widget/:agentId/message uses to tell the visitor `deferred: true`.
  const agentProviderResult = await query<{ llm_provider: string; llm_model: string; partner_demo_of: string | null }>(
    SQL_REPLY_GATE_PROVIDER, [agentId, organizationId]
  );
  // web-65: el agente de demo de un socio tiene sus propios límites (funciones de Pro, tope de mensajes propio)
  const isDemoAgent = !!agentProviderResult.rows[0]?.partner_demo_of;
  const planLimits = limitsForAgent(plan, agentProviderResult.rows[0]);
  // web-80: con un modelo retirado responde Haiku 5.5 (Anthropic): la puerta mira ese proveedor
  const gateRow = agentProviderResult.rows[0];
  const gateProvider = gateRow ? resolveAgentLlmModel(gateRow.llm_provider, gateRow.llm_model).provider : undefined;
  const gate = await replyGate(organizationId, org, gateProvider, undefined, {
    agentId: isDemoAgent ? agentId : null,
  });

  // Suspension is a stronger gate than channel/usage limits — a suspended org is blocked outright,
  // regardless of which channel or how much quota remains. web-62: the message is saved first (before
  // the refactor it was lost).
  if (gate.kind === 'suspended') {
    console.log(`[msg-worker] Org ${organizationId} is suspended — saving user message, skipping LLM`);
    await saveUserMessageWithoutReply();
    try {
      getIO().to(`org:${organizationId}`).emit('org:suspended', { reason: 'active_check' });
    } catch {
      // WebSocket might not be initialized in test
    }
    return;
  }

  // Centralized channel gate for all 6 channels — defense in depth, runs before the usage check
  // so a disallowed channel is rejected even if the org still has message quota left.
  const channelAllowed = conv.channel === 'web' || planLimits.channels.includes(conv.channel);
  if (!channelAllowed) {
    console.log(`[msg-worker] Channel '${conv.channel}' not allowed on plan '${plan}' for org ${organizationId} — skipping`);
    try {
      getIO().to(`org:${organizationId}`).emit('channel:restricted', {
        conversationId,
        agentId,
        channel: conv.channel,
        requiredPlan: getMinimumPlanForChannel(conv.channel),
      });
    } catch {
      // WebSocket might not be initialized in test
    }
    return;
  }

  // Resolve BYO key for Enterprise
  let byoApiKey: string | undefined;
  if (plan === 'enterprise') {
    const { decrypt } = await import('../config/encryption');
    // Will be resolved per provider when calling LLM
    const byoOpenAI = org?.byo_openai_key_encrypted ? decrypt(org.byo_openai_key_encrypted) : undefined;
    const byoAnthropic = org?.byo_anthropic_key_encrypted ? decrypt(org.byo_anthropic_key_encrypted) : undefined;
    // Set temporarily — actual resolution happens below based on provider
    byoApiKey = byoOpenAI ?? byoAnthropic;
    void byoApiKey; // resolved per provider below
  }

  const hasByoKey = gate.kind === 'ok' && gate.byoCovered;

  if (gate.kind === 'usage_limit') {
    console.log(`[msg-worker] Usage limit reached for org ${organizationId} — saving user message, skipping LLM`);
    await saveUserMessageWithoutReply();
    // Notify via WebSocket
    try {
      getIO().to(`org:${organizationId}`).emit('usage:limit_reached', {
        conversationId,
        current: gate.current,
        limit: gate.limit,
      });
    } catch {
      // WebSocket might not be initialized in test
    }
    return;
  }

  // Step 5: Fetch agent
  const agentResult = await query<AgentRow>(
    'SELECT id, organization_id, name, system_prompt, llm_provider, llm_model, temperature, max_tokens, context_window_messages, message_buffer_seconds, variables, status, published_at, handoff_config FROM agents WHERE id = $1 AND organization_id = $2',
    [agentId, organizationId]
  );
  const agent = agentResult.rows[0];
  if (!agent || agent.status === 'draft') {
    console.error(`[msg-worker] Agent not found or not published: ${agentId}`);
    return;
  }
  // web-80: un agente con un modelo retirado nunca deja de responder: usa Haiku 5.5 (sin datos del cliente en el aviso)
  {
    const m = resolveAgentLlmModel(agent.llm_provider, agent.llm_model);
    if (m.replaced) {
      console.warn(`[msg-worker] Agent ${agentId}: retired model replaced by ${m.model}`);
      agent.llm_provider = m.provider;
      agent.llm_model = m.model;
    }
  }

  // web-104: "Confirmo" y nada más → una línea fija, sin IA. Cuenta como cualquier respuesta enviada.
  if (reminderReply?.kind === 'confirm' && reminderReply.pure && imageItems.length === 0) {
    const text = CONFIRMED_REPLY[reminderReply.language];
    const metadata = { appointmentConfirmed: { appointmentId: reminderReply.appointmentId } };
    const saved = await saveMessages(
      conversationId, userMessageText, text, metadata, hasVoiceTranscription ? { isVoiceMessage: true } : undefined, [],
      earliestReceipt(bufferedItems), pending?.lastUser ?? null
    );
    await updateConversation(conversationId, (pending ? 0 : bufferedItems.length) + 1);
    if (isDemoAgent) await incrementDemoMessages(agentId);
    else if (!hasByoKey) await incrementMessages(organizationId);
    if (conv.channel === 'whatsapp') await incrementWhatsAppMessages(organizationId);
    notifyClients(organizationId, conversationId, userMessageText, text, saved, metadata, [], !pending);
    const outcome = await sendToChannel(conv, conversationId, agentId, text);
    if (outcome) await recordSendOutcome(saved.assistantMsgId, outcome);
    return;
  }

  // Step 6: Fetch enabled tools
  const toolsResult = await query<AgentToolRow>(
    'SELECT id, type, name, description, config, is_enabled FROM agent_tools WHERE agent_id = $1 AND is_enabled = true ORDER BY created_at, id',
    [agentId]
  );
  // Step 7: Build context
  const contextWindowMessages = Math.min(
    agent.context_window_messages,
    planLimits.contextWindowMessages
  );
  const maxTokens = Math.min(agent.max_tokens, planLimits.maxTokensPerResponse);

  // 7a. Build system prompt with variable instructions
  // Step 1: inject {{config.X}} from the agent's effective schema+values BEFORE
  // any other transformation. Captured variables and RAG context are then
  // appended to the substituted prompt — never to the raw one — so the LLM
  // never sees unresolved placeholders. See agent-config.service.ts.
  const variables = Array.isArray(agent.variables) ? agent.variables : [];
  const variableInstructions = buildVariableCaptureInstructions(variables, { channel: conv.channel });
  let fullSystemPrompt = await renderSystemPromptWithConfig(agentId, agent.system_prompt);
  // web-76d: {{contacto.telefono}} / {{contact.phone_last4}} etc. quedan escritas tal cual en el system
  // estable (igual para todas las conversaciones del agente, cacheado 1 h); su valor va en el bloque por
  // conversación (buildSystemParts). Fuente: el remitente de WhatsApp (channel_metadata.wa_from), nunca
  // contacts.phone. No registrar el teléfono en los logs.
  const contactPhone = contactPhoneFromConversation(conv.channel, conv.channel_metadata);
  if (variableInstructions) {
    fullSystemPrompt += '\n\n' + variableInstructions;
  }
  // web-76c: el system lleva solo lo que es igual en toda la conversación (se cachea); lo que cambia en
  // cada mensaje va en el bloque del turno, dentro del mensaje nuevo del cliente (prompt-assembly.service).
  const stableBlocks: string[] = [fullSystemPrompt];
  const turnBlocks: Array<string | null> = [];
  // Current captured values (A2b): the model sees state, not only definitions. Cambia por mensaje → turno.
  turnBlocks.push(buildCapturedValuesBlock(conv.captured_variables, variables.map((v) => v.name)) || null);

  // 7b. RAG context (depende del mensaje → turno)
  const hasRAG = await hasKnowledgeBase(agentId);
  if (hasRAG) {
    turnBlocks.push((await queryKnowledgeBase(agentId, userMessageText)) || null);
  }

  // 7b-2. Click-to-WhatsApp Ad referral context (Day 25, completed here).
  // routes/whatsapp.ts already saves { referral, referredProduct } into
  // conversations.channel_metadata on first contact — see buildAdReferralContext
  // in agent-config.service.ts for the shared block (worker + preview parity).
  const channelMetadata = conv.channel_metadata ?? {};
  const referral = channelMetadata['referral'] as CTWAReferral | undefined;
  const referredProduct = channelMetadata['referredProduct'];
  // Se guarda una vez al primer contacto: igual en la conversación, distinto entre conversaciones →
  // bloque por conversación (web-76d), no el system estable.
  const referralContext = buildAdReferralContext(referral, referredProduct);

  // 7c. Conversation history
  const historyResult = await query<MessageRow>(
    `SELECT id, role, content, metadata, created_at
     FROM messages
     WHERE conversation_id = $1 AND role IN ('user', 'assistant', 'human', 'system')
     ORDER BY created_at DESC
     LIMIT $2`,
    [conversationId, contextWindowMessages * 4] // fetch more: system + intermediate rows are filtered/folded
  );
  // web-96: the pending messages go in as the current message, never twice
  const currentIds = new Set(pending?.ids ?? []);
  const historyRows = historyResult.rows
      .reverse()
      .filter((m) => !currentIds.has(m.id))
      // cart_action: orden interna al widget (add_to_cart_widget), no es parte de lo que dijo el agente.
      .filter((m) => !(m.metadata as Record<string, unknown> | null)?.['cart_action'])
      .filter((m) => !(m.metadata as Record<string, unknown> | null)?.['cart_query'])
      .filter((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'human' ||
        (m.role === 'system' && (m.metadata as Record<string, unknown>)?.['type'] === 'intervention_summary'));
  const history: ChatMessage[] = buildHistory(historyRows, contextWindowMessages);
  // web-96: un asesor respondió desde la app WhatsApp Business → nota por conversación (worker y preview)
  const businessAppNote = buildBusinessAppNoteBlock(historyRows);
  // web-99c: el cliente acaba de pulsar "no" en una plantilla del seguimiento → despedida breve, nada más
  const optOutNote = conv.channel === 'whatsapp' ? await proactiveOptOutNote(conversationId) : null;

  // Step 8: herramientas (servicio compartido con la vista previa y el seguimiento proactivo, web-101).
  // El plan se revisa otra vez aquí: una herramienta de un plan mayor no corta el mensaje, solo no se ofrece.
  const toolset = await buildAgentToolset({
    agentId,
    organizationId,
    conversationId,
    channel: conv.channel,
    planLimits,
    plan,
    rows: toolsResult.rows,
    variables,
    handoffConfig: resolveHandoffConfig(agent.handoff_config),
    logPrefix: '[msg-worker]',
    dropiInput: async () => {
      // Confirmation rule turn counter: user messages already saved + the one being processed
      // (it is saved after the tool loop, in saveMessages).
      const turns = await query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM messages WHERE conversation_id = $1 AND role = 'user'`,
        [conversationId]
      );
      // Server receipt time of the newest buffered message (set by pushToBuffer) and the buyer's last
      // text: dropi_confirmar_pedido needs a message received after the summary turn that says yes.
      const receipts = bufferedItems
        .map((item) => item.receivedAt)
        .filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
      const lastText = [...textItems].reverse().find((item) => item.content)?.content ?? '';
      return {
        ...dropiIdentityOf(conv),
        scopeId: conversationId,
        conversationId,
        previewSessionId: null,
        currentUserTurn: Number(turns.rows[0]?.n ?? 0) + 1,
        currentMessageReceivedAt: receipts.length > 0 ? Math.max(...receipts) : null,
        lastBuyerMessage: lastText,
      };
    },
  });
  emitRestrictedTools(toolset, { conversationId, agentId, organizationId });

  // web-104: con la sección "Citas" activa, el agente conoce las citas de este cliente y puede mover una
  const appointments =
    toolset.scheduling && conv.channel !== 'web'
      ? await appointmentTurn({
          organizationId,
          agentId,
          conversationId,
          calendarIds: allowedCalendarIdsOf(toolset.agentTools),
          planAllows: planLimits.proactiveFollowups,
          reply: reminderReply,
        })
      : null;
  if (appointments?.canReschedule) toolset.tools.push(rescheduleAppointmentToolDef);

  if (toolset.handoffOffered) {
    let handoffContactName: string | null = null;
    if (conv.contact_id) {
      try {
        const nameRes = await query<{ name: string | null }>('SELECT name FROM contacts WHERE id = $1', [conv.contact_id]);
        handoffContactName = nameRes.rows[0]?.name ?? null;
      } catch {
        handoffContactName = null;
      }
    }
    const knownCustomerName = resolveKnownCustomerName(handoffContactName, conv.captured_variables);
    // Cambia cuando se conoce el nombre del cliente a mitad de conversación → turno.
    turnBlocks.push(buildHumanHandoffPromptBlock(knownCustomerName));
    console.log(`[human-handoff] Prompt block added for conversation ${conversationId} name_known=${knownCustomerName !== null}`);
  }

  // Bandeja (web-45): outside business hours, the agent says when the team is back (once, only if asked)
  try {
    const inboxSettings = await getInboxSettings(organizationId);
    if (inboxSettings.outOfHoursNotice && inboxSettings.businessHours !== null) {
      const offHoursBlock = buildOutOfHoursPromptBlock(inboxSettings, (await getOrgTimezone(organizationId)) ?? 'UTC');
      // Depende de la hora → turno.
      if (offHoursBlock) turnBlocks.push(offHoursBlock);
    }
  } catch (err) {
    console.warn('[msg-worker] Business hours check skipped:', (err as Error).message);
  }

  // Instrucciones de agenda: fecha con el día, sin hora (estable durante el día → system).
  if (toolset.scheduling) {
    const { todayDate, todayDay, currentYear, calendars } = toolset.scheduling;
    if (calendars) {
      const calList = calendars.map((c) => `- "${c.name}" → calendar_id: ${c.id}`).join('\n');
      stableBlocks.push(`Today's date is ${todayDate} (${todayDay}). Always use the current year (${currentYear}) when interpreting user-mentioned dates and always output dates in YYYY-MM-DD format.\n\nYou have access to a scheduling system with multiple calendars:\n${calList}\n\nIMPORTANT: Use your system prompt instructions and the conversation context to determine which calendar to use. Do NOT ask the user which calendar or doctor — infer it from the conversation logic defined in your prompt. When calling check_availability or book_appointment, you MUST include the correct calendar_id based on your reasoning.\n\nScheduling flow:\n1. Determine the correct calendar based on conversation context and your prompt rules\n2. Call check_availability with the date AND the calendar_id\n3. Present the available slots to the user\n4. When the user confirms a slot, call book_appointment with date, time, name, and calendar_id`);
    } else {
      stableBlocks.push(`Today's date is ${todayDate} (${todayDay}). Always use the current year (${currentYear}) when interpreting user-mentioned dates and always output dates in YYYY-MM-DD format.\n\nYou have access to a scheduling system. When the user wants to book an appointment:\n1. First call check_availability with the requested date (YYYY-MM-DD, year ${currentYear}) to see available time slots\n2. Present the available slots to the user\n3. When the user confirms a slot, call book_appointment with the date, time, and the user's name`);
    }
  }

  // web-71c: reglas de la plataforma, al final y una sola vez (la misma función en los dos caminos)
  // web-76d: system estable (por agente) + bloque por conversación (variables de contacto, anuncio).
  const { system: stableSystem, conversationSystem } = buildSystemParts({
    stableBlocks,
    contactPhone,
    conversationBlocks: [referralContext, businessAppNote, optOutNote, appointments?.note ?? null],
  });
  fullSystemPrompt = stableSystem;
  const turnContext = buildTurnContext(turnBlocks);
  // web-76c: orden determinista de las herramientas (el caché de las herramientas no se pierde)
  const sortedTools = sortToolDefinitions(toolset.tools);

  // Resolve BYO API key for this agent's provider (Enterprise only)
  let resolvedByoKey: string | undefined;
  if (plan === 'enterprise') {
    const { decrypt: decryptKey } = await import('../config/encryption');
    const provider = agent.llm_provider as 'openai' | 'anthropic' | 'openrouter';
    if (provider === 'openai' && org?.byo_openai_key_encrypted) {
      try { resolvedByoKey = decryptKey(org.byo_openai_key_encrypted); } catch { /* invalid key */ }
    } else if (provider === 'anthropic' && org?.byo_anthropic_key_encrypted) {
      try { resolvedByoKey = decryptKey(org.byo_anthropic_key_encrypted); } catch { /* invalid key */ }
    }
  }

  // Step 9: LLM call with tool loop — build vision-aware user content
  const hasImages = imageItems.length > 0;
  const modelSupportsVision = supportsVision(agent.llm_provider, agent.llm_model);

  let userContent: string | ContentPart[];

  if (hasImages && modelSupportsVision) {
    const parts: ContentPart[] = [];
    const combinedText = textParts.join('\n');
    if (combinedText) {
      parts.push({ type: 'text', text: combinedText });
    }
    for (const img of imageItems) {
      if (img.data && img.mimeType) {
        // web-76c: copia reducida solo para el LLM (lo guardado no cambia). Todos los canales pasan por aquí.
        const small = await resizeImageForLlm({ mimeType: img.mimeType, data: img.data });
        parts.push({ type: 'image', mimeType: small.mimeType, data: small.data });
      }
    }
    if (!combinedText) {
      parts.unshift({ type: 'text', text: 'The user sent this image. Please analyze it and respond appropriately.' });
    }
    userContent = parts;
  } else if (hasImages && !modelSupportsVision) {
    const imageNote = imageItems.length === 1
      ? '[The user sent an image, but the current AI model does not support image analysis. Please let them know.]'
      : `[The user sent ${imageItems.length} images, but the current AI model does not support image analysis. Please let them know.]`;
    const combinedText = textParts.join('\n');
    userContent = combinedText ? `${combinedText}\n\n${imageNote}` : imageNote;
  } else {
    userContent = userMessageText;
  }

  // web-76c: tope de tokens de entrada (Haiku 5.5 cobra 5× por encima de 100.000): se quitan los mensajes
  // más viejos del historial. El bloque del turno va en este mensaje y nunca se guarda.
  const fitted = fitMessagesToBudget(joinSystemParts(fullSystemPrompt, conversationSystem), sortedTools, [
    ...history,
    { role: 'user', content: userContent, ...(turnContext ? { turnContext } : {}) },
  ]);
  if (fitted.dropped > 0) {
    console.warn(
      `[msg-worker] Input over token budget in conversation ${conversationId}: dropped ${fitted.dropped} oldest history message(s), estimate now ${fitted.estimate}`
    );
  }
  const messages: ChatMessage[] = fitted.messages;

  let finalResponse = '';
  let totalTokensUsed = 0;
  const llmUsage = emptyUsage();
  const toolsCalledLog: string[] = [];
  let sawEmptyShippingZones = false;
  let currentMessages = [...messages];
  // Intermediate texts already delivered to the channel (before their tools ran).
  const deliveredIntermediates: string[] = [];
  // web-48: resultado del envío de cada texto que ya salió, por texto (los intermedios se reordenan abajo)
  const sentOutcomes = new Map<string, SendOutcome[]>();
  const rememberOutcome = (text: string, outcome: SendOutcome | null) => {
    if (!outcome) return;
    sentOutcomes.set(text, [...(sentOutcomes.get(text) ?? []), outcome]);
  };
  const takeOutcome = (text: string): SendOutcome | null => sentOutcomes.get(text)?.shift() ?? null;
  let toolTrace: TraceIteration[] = [];
  let finalAlreadyDelivered = false;

  const toolContext: AgentToolContext = { conversationId, organizationId, agentId, logPrefix: '[msg-worker]' };
  const recoverLeakedCaptures = async (
    captures: Parameters<typeof extractedCapturesToToolCalls>[0]
  ): Promise<void> => {
    console.warn(
      `[msg-worker] Recovered ${captures.length} leaked capture_variable call(s) from LLM text. Conversation ${conversationId}.`
    );
    for (const tc of extractedCapturesToToolCalls(captures)) {
      // Side effects only; results are not fed back to the LLM.
      await executeTool(tc, toolset, toolContext);
      toolsCalledLog.push(`${tc.name}(${JSON.stringify(tc.arguments)})[recovered]`);
    }
  };

  try {
    const loop = await runToolLoop({
      messages,
      maxIterations: MAX_TOOL_ITERATIONS,
      callLLM: (msgs) =>
        chat({
          provider: agent.llm_provider as 'openai' | 'anthropic' | 'openrouter',
          model: agent.llm_model,
          system: fullSystemPrompt,
          conversationSystem,
          cacheSystem: true,
          messages: msgs,
          tools: sortedTools.length > 0 ? sortedTools : undefined,
          temperature: parseFloat(agent.temperature),
          maxTokens,
          byoApiKey: resolvedByoKey,
        }),
      executeTool: async (toolCall) => {
        const result = await executeTool(toolCall, toolset, toolContext);
        toolsCalledLog.push(`${toolCall.name}(${JSON.stringify(toolCall.arguments)})`);
        if (isEmptyShippingZonesResult(toolCall.name, result)) {
          sawEmptyShippingZones = true;
        }
        return result;
      },
      onIntermediateText: async (text) => {
        deliveredIntermediates.push(text);
        // Email replies are one message: intermediates are folded into it at send time.
        if (conv.channel !== 'email') {
          rememberOutcome(text, await sendToChannel(conv, conversationId, agentId, text));
        }
      },
      onLeakedCaptures: recoverLeakedCaptures,
    });
    finalResponse = loop.finalResponse;
    totalTokensUsed = loop.totalTokens;
    Object.assign(llmUsage, loop.usage);
    currentMessages = loop.messages;
    toolTrace = loop.trace;
    // Loop cut by the iteration cap (or an empty closing answer) after text was
    // already delivered: that text IS the answer; do not send it twice.
    if (
      finalResponse.replace(/[\s\p{P}]/gu, '').length < 5 &&
      deliveredIntermediates.length > 0 &&
      conv.channel !== 'email'
    ) {
      finalResponse = deliveredIntermediates.pop()!;
      finalAlreadyDelivered = true;
    }
  } catch {
    // Retry once
    try {
      const retryResponse = await chat({
        provider: agent.llm_provider as 'openai' | 'anthropic' | 'openrouter',
        model: agent.llm_model,
        system: fullSystemPrompt,
          conversationSystem,
        cacheSystem: true,
        messages,
        temperature: parseFloat(agent.temperature),
        maxTokens,
        byoApiKey: resolvedByoKey,
      });
      finalResponse = stripAndExtractToolCallArtifacts(retryResponse.content).cleaned;
      totalTokensUsed = retryResponse.usage.totalTokens;
      Object.assign(llmUsage, addUsage(emptyUsage(), retryResponse.usage));
    } catch (retryErr) {
      console.error('[msg-worker] LLM failed after retry:', retryErr);
      // web-76b: saldo agotado / clave inválida con la clave de la plataforma → una alerta a los superadmins
      void reportLlmProviderFailure({
        provider: agent.llm_provider as 'openai' | 'anthropic' | 'openrouter',
        err: retryErr,
        byoKey: !!resolvedByoKey,
      });
      // Save error message
      const errorMessage = 'Estoy teniendo un problema técnico en este momento. Dame un momento e intento de nuevo.';
      const errorMeta = { error: true, errorMessage: (retryErr as Error).message };
      // web-96: a pending reply never saves the user messages again (they are already in the conversation)
      const errorSaved = await saveMessages(
        conversationId, userMessageText, errorMessage, errorMeta, undefined, [], earliestReceipt(bufferedItems), pending?.lastUser ?? null
      );
      await updateConversation(conversationId, pending ? 1 : 2);
      notifyClients(organizationId, conversationId, userMessageText, errorMessage, errorSaved, errorMeta, [], !pending);
      return;
    }
  }

  // Guard against invented shipping costs when check_shipping_zones returned
  // zones: [] (no fixed rate to quote — e.g. a dynamic carrier-calculated
  // rate). Prompt rules alone weren't reliable enough in production testing.
  if (sawEmptyShippingZones && !finalAlreadyDelivered && mentionsShippingCost(finalResponse)) {
    console.warn(`[shipping-guard] Corrected invented shipping cost in conversation ${conversationId}`);
    try {
      finalResponse = await correctShippingHallucination(
        agent.llm_provider as 'openai' | 'anthropic' | 'openrouter',
        agent.llm_model,
        currentMessages,
        finalResponse
      );
    } catch (err) {
      console.error('[shipping-guard] Correction call failed, keeping original response:', err);
    }
  }

  // Guard against minimal/empty responses (e.g. "...", ".", empty)
  const isMinimalResponse = (text: string): boolean => {
    const stripped = text.replace(/[\s\p{P}]/gu, '');
    return stripped.length < 5;
  };

  if (isMinimalResponse(finalResponse)) {
    console.warn(`[msg-worker] Minimal LLM response detected (length=${finalResponse.length}) — retrying`);
    try {
      const retryResponse = await chat({
        provider: agent.llm_provider as 'openai' | 'anthropic' | 'openrouter',
        model: agent.llm_model,
        system: fullSystemPrompt,
          conversationSystem,
        cacheSystem: true,
        messages,
        temperature: parseFloat(agent.temperature),
        maxTokens,
        byoApiKey: resolvedByoKey,
      });
      if (!isMinimalResponse(retryResponse.content)) {
        finalResponse = stripAndExtractToolCallArtifacts(retryResponse.content).cleaned;
        totalTokensUsed += retryResponse.usage.totalTokens;
        addUsage(llmUsage, retryResponse.usage);
      } else {
        console.warn(`[msg-worker] Retry also returned minimal response (length=${retryResponse.content.length})`);
        finalResponse = 'Disculpa, no pude procesar tu mensaje. ¿Podrías repetirlo?';
      }
    } catch (retryErr) {
      console.error('[msg-worker] Retry for minimal response failed:', retryErr);
      finalResponse = 'Disculpa, no pude procesar tu mensaje. ¿Podrías repetirlo?';
    }
  }

  // Dropi: the buyer must see the summary they will confirm. If this turn prepared an order and no
  // text of the turn shows its total, the server adds the fixed summary line to the reply.
  const dropiSummaryLine = dropiSummaryFallback(toolset.dropiSales, [...deliveredIntermediates, finalResponse]);
  if (dropiSummaryLine) {
    if (finalAlreadyDelivered) {
      // The final text already went out as an intermediate: keep it as such and send the line alone.
      deliveredIntermediates.push(finalResponse);
      finalResponse = dropiSummaryLine;
      finalAlreadyDelivered = false;
    } else {
      finalResponse = finalResponse.trim() ? `${finalResponse}\n\n${dropiSummaryLine}` : dropiSummaryLine;
    }
  }

  // Step 10: Save messages
  const msgMetadata: Record<string, unknown> = {
    tokensUsed: totalTokensUsed,
    // web-76b: uso sumado de todas las vueltas (cacheRead/Write solo en Anthropic)
    inputTokens: llmUsage.inputTokens,
    outputTokens: llmUsage.outputTokens,
    cacheReadTokens: llmUsage.cacheReadTokens,
    cacheWriteTokens: llmUsage.cacheWriteTokens,
    // web-76c: desglose de la escritura en caché y costo estimado (USD) sumado en todas las vueltas
    cacheWrite5mTokens: llmUsage.cacheWrite5mTokens,
    cacheWrite1hTokens: llmUsage.cacheWrite1hTokens,
    costUsd: llmUsage.costUsd,
    toolsCalled: toolsCalledLog,
    model: agent.llm_model,
    latencyMs: 0,
  };
  // Provider-neutral record of this turn's tool exchanges (re-sent to the LLM for the last turns).
  if (toolTrace.length > 0) {
    msgMetadata['toolTrace'] = toolTrace;
  }

  const userMsgMeta: Record<string, unknown> = {};
  if (hasImages) {
    userMsgMeta['hasImages'] = true;
    userMsgMeta['imageCount'] = imageItems.length;
    userMsgMeta['images'] = imageItems.map((img) => ({
      mimeType: img.mimeType,
      data: img.data,
      hasCaption: !!img.content,
    }));
  }
  if (hasVoiceTranscription) {
    userMsgMeta['isVoiceMessage'] = true;
  }

  const savedMessages = await saveMessages(
    conversationId,
    userMessageText,
    finalResponse,
    msgMetadata,
    Object.keys(userMsgMeta).length > 0 ? userMsgMeta : undefined,
    deliveredIntermediates,
    earliestReceipt(bufferedItems),
    pending?.lastUser ?? null
  );

  // The summary shown in this turn is now saved (and is sent below, in Step 14).
  await markDropiSummaryDelivered(toolset.dropiSales);

  // web-76c: costo IA del mes sobre el precio del plan → alerta a los superadmins (como mucho 1 al día)
  if (llmUsage.costUsd > 0) void checkAiCostAlert(organizationId);

  // Step 11: Update conversation stats (web-96: pending user messages were already counted when saved)
  const userDelta = pending ? 0 : bufferedItems.length;
  await updateConversation(conversationId, userDelta + 1 + deliveredIntermediates.length);

  // Step 12: Increment usage counter (skip when the Enterprise BYO key covers the agent's provider)
  // web-65: los del agente de demo van a su propio contador, nunca al del plan
  if (isDemoAgent) {
    await incrementDemoMessages(agentId);
  } else if (!hasByoKey) {
    await incrementMessages(organizationId);
  }

  // WhatsApp-specific Meta cost counter — independent of GenSmart's plan quota, and NOT
  // skipped for BYO key orgs: Meta charges per WhatsApp service message regardless of which
  // LLM provider/key the agent uses.
  if (conv.channel === 'whatsapp') {
    await incrementWhatsAppMessages(organizationId);
  }

  // Step 13: Emit WebSocket events
  // toolTrace is engine-internal (up to ~3 KB per call): keep it out of the socket payload.
  const { toolTrace: _omitTrace, ...wsMetadata } = msgMetadata;
  void _omitTrace;
  notifyClients(organizationId, conversationId, userMessageText, finalResponse, savedMessages, wsMetadata, deliveredIntermediates, !pending);

  // web-48: los textos que ya salieron guardan su wamid (o la falla) ahora que tienen fila
  for (let i = 0; i < deliveredIntermediates.length; i++) {
    const outcome = takeOutcome(deliveredIntermediates[i]!);
    const row = savedMessages.intermediates[i];
    if (outcome && row) await recordSendOutcome(row.id, outcome);
  }
  if (finalAlreadyDelivered) {
    const outcome = takeOutcome(finalResponse);
    if (outcome) await recordSendOutcome(savedMessages.assistantMsgId, outcome);
  }

  // Step 14b: Trigger AI scoring after enough messages (threshold: 6)
  const updatedMessageCount = (conv.message_count ?? 0) + userDelta + 1 + deliveredIntermediates.length;
  if (updatedMessageCount >= 6) {
    try {
      const scoreCheck = await query<{ ai_score: number | null }>(
        'SELECT ai_score FROM conversations WHERE id = $1 AND organization_id = $2',
        [conversationId, organizationId]
      );
      if (scoreCheck.rows[0]?.ai_score === null) {
        const { scoringQueue } = await import('../config/queues');
        await scoringQueue.add(
          'score-conversation',
          { conversationId, organizationId, trigger: 'message_threshold' },
          { delay: 5000, jobId: `score-${conversationId}` }
        );
      }
    } catch (err) {
      console.warn('[msg-worker] Could not enqueue scoring job:', (err as Error).message);
    }
  }

  // Step 14: Send via channel
  if (!finalAlreadyDelivered) {
    const sendText = conv.channel === 'email' ? [...deliveredIntermediates, finalResponse].join('\n\n') : finalResponse;
    const outcome = await sendToChannel(conv, conversationId, agentId, sendText);
    if (outcome) await recordSendOutcome(savedMessages.assistantMsgId, outcome);
  }

  // web-98: seguimiento proactivo. Con el interruptor global, el plan y el agente lo permiten: cancela lo
  // pendiente y programa el siguiente intento (también en pendingReply). Nunca lanza.
  await onAgentReplied({
    conversationId,
    agentId,
    organizationId,
    channel: conv.channel,
    plan,
    partnerDemoOf: agentProviderResult.rows[0]?.partner_demo_of ?? null,
  });
}

/** Reservar una cita se hace aquí; todo lo demás, en el servicio compartido (web-101). */
async function executeTool(toolCall: ToolCall, toolset: AgentToolset, ctx: AgentToolContext): Promise<string> {
  const { name, arguments: args } = toolCall;
  const { conversationId, organizationId } = ctx;

  // web-104: mover una cita del cliente. Solo si se ofreció en este turno; la cita se valida en el servidor
  if (name === RESCHEDULE_TOOL && toolset.tools.some((t) => t.name === RESCHEDULE_TOOL)) {
    return executeReschedule({ organizationId, conversationId, calendarIds: allowedCalendarIdsOf(toolset.agentTools), args });
  }

  // Scheduling tool — book appointment
  if (name === 'book_appointment') {
    const date = String(args['date'] ?? '');
    const time = String(args['time'] ?? '');
    const personName = String(args['name'] ?? 'Guest');

    if (!date || !time) return 'Please provide both date and time for the appointment.';

    // Multi-calendar: the model may only use the calendars configured on the scheduling tool
    const allowedCalendarIds = allowedCalendarIdsOf(toolset.agentTools);
    const choice = pickAllowedCalendarId(String(args['calendar_id'] ?? ''), allowedCalendarIds);
    if (!choice.ok) {
      return choice.reason === 'none'
        ? 'No calendar configured for this agent.'
        : `The calendar_id provided is not valid for this agent. Valid calendar_id values: ${allowedCalendarIds.join(', ')}.`;
    }
    const calendarId = choice.calendarId;

    // Get slot duration and timezone from calendar
    let slotDuration = 30;
    let calendarTimezone = 'UTC';
    try {
      const { query: dbQuery } = await import('../config/database');
      const calResult = await dbQuery<{ slot_duration: number; timezone: string }>(
        'SELECT slot_duration, timezone FROM calendars WHERE id = $1 AND organization_id = $2',
        [calendarId, organizationId]
      );
      if (calResult.rows[0]) {
        slotDuration = calResult.rows[0].slot_duration;
        calendarTimezone = calResult.rows[0].timezone || 'UTC';
      }
    } catch {
      // use defaults
    }

    // Find or look up contact for this conversation
    // web-77: la cita guarda contacto, conversación y agente (para la Agenda y la exportación)
    let contactId: string | null = null;
    let bookingAgentId: string | null = null;
    try {
      const { query: dbQuery } = await import('../config/database');
      const convResult = await dbQuery<{ contact_id: string | null; agent_id: string | null }>(
        'SELECT contact_id, agent_id FROM conversations WHERE id = $1 AND organization_id = $2',
        [conversationId, organizationId]
      );
      contactId = convResult.rows[0]?.contact_id ?? null;
      bookingAgentId = convResult.rows[0]?.agent_id ?? null;
    } catch {
      // ignore
    }

    // Booking limits (each booking can send mail to an address the customer typed). If Redis is
    // unavailable the booking is allowed, like the other limiters.
    const bumpCounter = async (key: string, windowSeconds: number): Promise<number | null> => {
      try {
        const count = await redis.incr(key);
        if (count === 1) await redis.expire(key, windowSeconds);
        return count;
      } catch {
        console.warn('[worker] Booking rate limit unavailable (Redis error): booking allowed');
        return null;
      }
    };
    const convCount = await bumpCounter(bookingConversationKey(conversationId), BOOKING_LIMITS.perConversation.windowSeconds);
    if (convCount !== null && isOverLimit(convCount, BOOKING_LIMITS.perConversation.max)) {
      return 'Booking limit reached for now. Please try again later or contact the business directly.';
    }
    const calCount = await bumpCounter(bookingCalendarKey(calendarId), BOOKING_LIMITS.perCalendar.windowSeconds);
    if (calCount !== null && isOverLimit(calCount, BOOKING_LIMITS.perCalendar.max)) {
      return 'Booking limit reached for now. Please try again later or contact the business directly.';
    }

    // Convert local calendar time → UTC for storage
    const startUTC = localTimeToUTC(date, time, calendarTimezone);
    const startTime = startUTC.toISOString();
    const endTime = new Date(startUTC.getTime() + slotDuration * 60000).toISOString();

    try {
      // Generate AI summary of the conversation BEFORE creating the appointment,
      // so it can be stored as the appointment's description (and reused in emails).
      let meetingSummary = '';
      try {
        const summaryMessages = await query<{ role: string; content: string }>(
          `SELECT role, content FROM messages
           WHERE conversation_id = $1 AND role IN ('user', 'assistant', 'human')
           ORDER BY created_at DESC LIMIT 20`,
          [conversationId]
        );

        if (summaryMessages.rows.length > 0) {
          const transcript = summaryMessages.rows
            .reverse()
            .map((m) => `${m.role === 'user' ? 'Customer' : 'Agent'}: ${m.content}`)
            .join('\n');

          const { chat: llmChat } = await import('../services/llm.service');
          const summaryResponse = await llmChat({
            provider: 'openai',
            model: 'gpt-4o-mini',
            messages: [{
              role: 'user',
              content: `Based on this conversation, write a brief 2-3 sentence summary of what this upcoming meeting will be about. Focus on the customer's needs, interests, and any specific topics they want to discuss. Write in the same language the conversation was held in.\n\nConversation:\n${transcript}\n\nMeeting summary:`,
            }],
            temperature: 0.3,
            maxTokens: 150,
          });
          meetingSummary = summaryResponse.content.trim();
        }
      } catch (summaryErr) {
        console.error('[worker] Failed to generate meeting summary:', summaryErr);
        // Non-fatal — continue without summary
      }

      await createAppointment(organizationId, {
        calendarId,
        contactId,
        conversationId,
        agentId: bookingAgentId,
        title: `Appointment — ${personName}`,
        description: meetingSummary || null,
        startTime,
        endTime,
        service: typeof args['service'] === 'string' ? args['service'] : null,
      });

      // Emails: the new-appointment notice goes in the owner's language; the confirmation in the
      // customer's (customer_language from the model), or the owner's when it is missing
      const { getOrgOwnerLanguage } = await import('../services/email-language.service');
      const ownerLanguage = await getOrgOwnerLanguage(organizationId);
      const customerLanguage =
        args['customer_language'] === 'es' || args['customer_language'] === 'en' ? args['customer_language'] : ownerLanguage;

      // Send email notification to calendar owner
      try {
        const calNotifResult = await query<{ notification_email: string | null; name: string }>(
          'SELECT notification_email, name FROM calendars WHERE id = $1 AND organization_id = $2',
          [calendarId, organizationId]
        );
        const notifEmail = calNotifResult.rows[0]?.notification_email;
        const calName = calNotifResult.rows[0]?.name || 'Calendar';
        if (notifEmail) {
          const { sendRendered } = await import('../config/email');
          const { appointmentNewEmail } = await import('../emails');
          await sendRendered(
            notifEmail,
            appointmentNewEmail(
              {
                personName,
                date,
                time,
                calendarName: calName,
                phone: args['phone'] ? String(args['phone']) : null,
                summary: meetingSummary || null,
              },
              ownerLanguage
            )
          );
        }
      } catch (emailErr) {
        console.error('[worker] Failed to send appointment notification email:', emailErr);
      }

      // Send confirmation email to the end user (if email was captured)
      try {
        const contactEmailResult = await query<{ email: string | null; name: string | null }>(
          `SELECT co.email, co.name FROM contacts co
           JOIN conversations cv ON cv.contact_id = co.id
           WHERE cv.id = $1 AND cv.organization_id = $2`,
          [conversationId, organizationId]
        );
        const contactEmail = contactEmailResult.rows[0]?.email;
        const contactName = contactEmailResult.rows[0]?.name || personName;

        // At most 3 confirmation emails per address per 24h (key built from a hash of the address)
        let sendConfirmation = !!contactEmail;
        if (contactEmail) {
          const mailCount = await bumpCounter(confirmationEmailKey(contactEmail), BOOKING_LIMITS.confirmationEmailPerAddress.windowSeconds);
          if (mailCount !== null && isOverLimit(mailCount, BOOKING_LIMITS.confirmationEmailPerAddress.max)) {
            sendConfirmation = false;
            console.warn('[worker] Confirmation email limit reached for an address: booking kept, email not sent');
          }
        }

        if (contactEmail && sendConfirmation) {
          const { sendRendered } = await import('../config/email');
          const { appointmentConfirmedEmail } = await import('../emails');

          const namesResult = await query<{ calendar_name: string | null; org_name: string | null }>(
            `SELECT c.name AS calendar_name, o.name AS org_name
             FROM calendars c JOIN organizations o ON o.id = c.organization_id
             WHERE c.id = $1 AND c.organization_id = $2`,
            [calendarId, organizationId]
          );
          const calName = namesResult.rows[0]?.calendar_name || 'Calendar';
          const businessName = namesResult.rows[0]?.org_name || calName;

          await sendRendered(
            contactEmail,
            appointmentConfirmedEmail(
              {
                contactName,
                businessName,
                calendarName: calName,
                date,
                time,
                startTime: new Date(startTime).toISOString(),
                endTime: new Date(endTime).toISOString(),
                summary: meetingSummary || null,
              },
              customerLanguage
            )
          );
          console.log('[worker] Confirmation email sent to end user');
        }
      } catch (userEmailErr) {
        console.error('[worker] Failed to send user confirmation email:', userEmailErr);
        // Non-fatal — booking is already confirmed
      }

      return `Appointment confirmed for ${date} at ${time}. We look forward to seeing you, ${personName}!`;
    } catch (err) {
      return `Could not book the appointment: ${(err as Error).message}. Please choose another slot.`;
    }
  }

  return executeAgentTool(toolCall, toolset, ctx);
}

interface SavedMessages {
  userMsgId: string;
  assistantMsgId: string;
  userCreatedAt: string;
  assistantCreatedAt: string;
  intermediates: Array<{ id: string; createdAt: string }>;
}

async function saveMessages(
  conversationId: string,
  userMessage: string,
  assistantMessage: string,
  metadata: Record<string, unknown>,
  userMetadata?: Record<string, unknown>,
  intermediateTexts: string[] = [],
  userReceivedAt: Date | null = null,
  /** web-96: the user message is already saved (pending reply) — only the assistant rows are inserted. */
  existingUser: { id: string; created_at: string } | null = null
): Promise<SavedMessages> {
  // web-77: the customer's message keeps its receipt time (not the save time, after the LLM answered).
  const userResult = existingUser
    ? { rows: [existingUser] }
    : await query<{ id: string; created_at: string }>(
        `INSERT INTO messages (conversation_id, role, content, metadata, created_at)
         VALUES ($1, 'user', $2, $3, COALESCE($4::timestamptz, NOW()))
         RETURNING id, created_at`,
        [conversationId, userMessage, JSON.stringify(userMetadata ?? {}), userReceivedAt ? userReceivedAt.toISOString() : null]
      );
  // Text the model wrote before running tools (already delivered to the channel), in order.
  const intermediates: Array<{ id: string; createdAt: string }> = [];
  for (const text of intermediateTexts) {
    const r = await query<{ id: string; created_at: string }>(
      `INSERT INTO messages (conversation_id, role, content, metadata, created_at)
       VALUES ($1, 'assistant', $2, $3, NOW())
       RETURNING id, created_at`,
      [conversationId, text, JSON.stringify({ intermediate: true })]
    );
    intermediates.push({ id: r.rows[0]!.id, createdAt: r.rows[0]!.created_at });
  }
  const assistantResult = await query<{ id: string; created_at: string }>(
    `INSERT INTO messages (conversation_id, role, content, metadata, created_at)
     VALUES ($1, 'assistant', $2, $3, NOW())
     RETURNING id, created_at`,
    [conversationId, assistantMessage, JSON.stringify(metadata)]
  );
  return {
    userMsgId: userResult.rows[0]!.id,
    assistantMsgId: assistantResult.rows[0]!.id,
    userCreatedAt: userResult.rows[0]!.created_at,
    assistantCreatedAt: assistantResult.rows[0]!.created_at,
    intermediates,
  };
}

interface PendingReply {
  ids: string[];
  items: BufferItem[];
  /** The newest pending user row: saveMessages reuses it instead of inserting the user message again. */
  lastUser: { id: string; created_at: string };
}

/**
 * web-96: the same items step 1 gets from the Redis buffer, rebuilt from saved user messages that are still
 * unanswered (no human/assistant row after them). Ids that got an answer meanwhile are dropped, so a job
 * that runs twice answers nothing the second time.
 */
async function loadPendingReply(conversationId: string, messageIds: string[]): Promise<PendingReply | null> {
  if (!messageIds.length) return null;
  const stillPending = new Set((await query<{ id: string }>(PENDING_USER_MESSAGES_SQL, [conversationId])).rows.map((r) => r.id));
  const ids = messageIds.filter((id) => stillPending.has(id));
  if (!ids.length) return { ids: [], items: [], lastUser: { id: '', created_at: '' } };
  const rows = await query<MessageRow>(
    `SELECT id, role, content, metadata, created_at FROM messages
     WHERE conversation_id = $1 AND role = 'user' AND id = ANY($2::uuid[])
     ORDER BY created_at, id`,
    [conversationId, ids]
  );
  const items: BufferItem[] = [];
  for (const row of rows.rows) {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const receivedAt = new Date(row.created_at).getTime();
    const images = Array.isArray(meta['images']) ? (meta['images'] as Array<Record<string, unknown>>) : [];
    const savedImages = images.filter((img) => typeof img['data'] === 'string' && typeof img['mimeType'] === 'string');
    const isImageOnly = savedImages.length > 0 && row.content === '[Image]';
    if (!isImageOnly && row.content) {
      items.push({
        type: 'text',
        content: row.content,
        ...(meta['isVoiceMessage'] ? { mimeType: 'audio/voice-transcription' } : {}),
        receivedAt,
      });
    }
    for (const img of savedImages) {
      items.push({ type: 'image', content: '', mimeType: img['mimeType'] as string, data: img['data'] as string, receivedAt });
    }
  }
  const last = rows.rows[rows.rows.length - 1];
  if (!last) return { ids: [], items: [], lastUser: { id: '', created_at: '' } };
  return { ids: rows.rows.map((r) => r.id), items, lastUser: { id: last.id, created_at: last.created_at } };
}

async function updateConversation(conversationId: string, messageDelta: number): Promise<void> {
  await query(
    `UPDATE conversations
     SET last_message_at = NOW(),
         message_count = message_count + $1,
         updated_at = NOW()
     WHERE id = $2`,
    [messageDelta, conversationId]
  );
}

function notifyClients(
  organizationId: string,
  conversationId: string,
  userMessage: string,
  assistantMessage: string,
  savedMessages?: SavedMessages,
  metadata?: Record<string, unknown>,
  intermediateTexts: string[] = [],
  /** web-96: false on a pending reply (the user messages were already sent to the dashboard when saved). */
  includeUser = true
): void {
  try {
    const io = getIO();
    const msgPayload = {
      conversationId,
      messages: [
        ...(includeUser
          ? [{
              id: savedMessages?.userMsgId,
              role: 'user',
              content: userMessage,
              createdAt: savedMessages?.userCreatedAt,
            }]
          : []),
        ...intermediateTexts.map((content, i) => ({
          id: savedMessages?.intermediates[i]?.id,
          role: 'assistant',
          content,
          metadata: { intermediate: true },
          createdAt: savedMessages?.intermediates[i]?.createdAt,
        })),
        {
          id: savedMessages?.assistantMsgId,
          role: 'assistant',
          content: assistantMessage,
          metadata,
          createdAt: savedMessages?.assistantCreatedAt,
        },
      ],
    };
    const updatePayload = {
      conversationId,
      lastMessage: assistantMessage.slice(0, 100),
      updatedAt: new Date().toISOString(),
    };
    // Emit to both org room (conversation list) and conv room (detail page)
    io.to(`org:${organizationId}`).emit('message:new', msgPayload);
    io.to(`conv:${conversationId}`).emit('message:new', msgPayload);
    io.to(`org:${organizationId}`).emit('conversation:update', updatePayload);
  } catch {
    // WebSocket might not be initialized
  }
}

export function startMessageWorker(): Worker<MessageJobData> {
  const worker = new Worker<MessageJobData>('message-processing', processMessage, {
    connection: createBullConnection(),
    concurrency: 5,
  });

  worker.on('completed', (job) => {
    console.log(`[msg-worker] Job ${job.id} completed`);
  });

  worker.on('failed', (job, err) => {
    console.error(`[msg-worker] Job ${job?.id} failed:`, err);
  });

  return worker;
}

/** Solo para los tests :db (web-45): procesar un trabajo sin levantar el Worker de BullMQ. */
export const processMessageForTests = processMessage;
