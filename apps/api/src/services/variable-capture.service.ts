import crypto from 'crypto';
import { query } from '../config/database';
import { ToolDefinition, ToolCall } from './llm.service';
import type { ExtractedCaptureCall } from '../utils/text';
import { NAME_FIELD_PATTERNS, EMAIL_FIELD_PATTERNS, PHONE_FIELD_PATTERNS } from './contact-field-patterns';
import { isPhoneVariable } from '@gensmart/shared';
import { checkContactLimit } from './contact.service';
import { notifyContactLimitReached } from './usage.service';
import { TEAM_VALUE_REJECTED, isTeamOnlyValueIn, type IdentityKind } from './team-messages';

export { NAME_FIELD_PATTERNS, EMAIL_FIELD_PATTERNS, PHONE_FIELD_PATTERNS };

export interface AgentVariable {
  name: string;
  type: 'string' | 'number' | 'email' | 'phone' | 'enum';
  required?: boolean;
  description?: string;
  options?: string[];
  mapsTo?: string;
}

/**
 * Build variable capture instructions to append to the system prompt.
 * web-78: en WhatsApp el teléfono del cliente ya se conoce (`wa_from`), así que el dato de teléfono se marca
 * para que el agente no lo pida (solo lo guarda si el cliente da otro número). El texto depende solo del
 * agente y del canal: es estable para todas las conversaciones (caché de web-76d).
 */
export function buildVariableCaptureInstructions(
  variables: AgentVariable[],
  options: { channel?: string | null } = {}
): string {
  if (!variables.length) return '';
  const onWhatsApp = options.channel === 'whatsapp';

  const variableLines = variables.map((v) => {
    const knownPhone = onWhatsApp && isPhoneVariable(v);
    let line = `- ${v.name} (${v.type}${v.required && !knownPhone ? ', REQUIRED' : ', OPTIONAL'})`;
    if (v.description) line += `: ${v.description}`;
    if (v.type === 'enum' && v.options?.length) {
      line += ` — options: ${v.options.join(' | ')}`;
    }
    if (knownPhone) {
      line +=
        " — ALREADY KNOWN: this chat is on WhatsApp, so the customer's number is already saved. Never ask the customer for their phone number; only capture this variable if they give a different number on their own.";
    }
    return line;
  });

  return [
    '---',
    'VARIABLE CAPTURE INSTRUCTIONS:',
    'During the conversation, naturally extract the following variables from the user.',
    'Do not ask for all variables at once — gather them organically as the conversation flows.',
    '',
    'Variables to capture:',
    ...variableLines,
    '',
    'HOW TO CAPTURE VARIABLES:',
    'You have access to a function/tool named `capture_variable`. When you identify a value, invoke it through the normal tool-use mechanism provided by this API.',
    'If you need to capture multiple variables in the same turn, invoke the tool multiple times — once per variable.',
    '',
    'CRITICAL — DO NOT DO THIS:',
    '- Never write JSON, code fences, or ```json blocks in your reply to the user.',
    '- Never output anything that looks like { "variable_name": ..., "variable_value": ... } as plain text.',
    '- Never describe the tool call in prose ("I am calling capture_variable with...").',
    'The tool invocation happens silently through the API. The user must only see your natural-language reply, not the mechanics of capture.',
  ].join('\n');
}

/** Tool definition to register with the LLM */
export const captureVariableToolDef: ToolDefinition = {
  name: 'capture_variable',
  description:
    'Capture a conversation variable value identified from the user message. Call this whenever you detect a value for a variable to capture.',
  parameters: {
    type: 'object',
    properties: {
      variable_name: {
        type: 'string',
        description: 'Name of the variable to capture',
      },
      variable_value: {
        type: 'string',
        description: 'Value captured from the conversation',
      },
    },
    required: ['variable_name', 'variable_value'],
  },
};

interface CaptureResult {
  success: boolean;
  message: string;
}

/** Qué dato del contacto guarda la variable: `mapsTo` manda; si no, el nombre de la variable. */
function contactFieldOf(varName: string, mapsTo?: string): IdentityKind | 'custom' {
  if (mapsTo === 'name' || mapsTo === 'email' || mapsTo === 'phone') return mapsTo;
  if (mapsTo && mapsTo !== 'none') return 'custom';
  // Legacy fallback: check variable name against known patterns
  const nameLower = varName.toLowerCase();
  if (NAME_FIELD_PATTERNS.includes(nameLower)) return 'name';
  if (EMAIL_FIELD_PATTERNS.includes(nameLower)) return 'email';
  if (PHONE_FIELD_PATTERNS.includes(nameLower)) return 'phone';
  return 'custom';
}

/** web-106: nombre, correo o teléfono (también por el tipo de la variable); null si es otro dato. */
export function identityKindOf(variable: Pick<AgentVariable, 'name' | 'mapsTo'> & { type?: string }): IdentityKind | null {
  const field = contactFieldOf(variable.name, variable.mapsTo);
  if (field !== 'custom') return field;
  return variable.type === 'email' || variable.type === 'phone' ? variable.type : null;
}

/** Handle a capture_variable tool call from the LLM */
export async function handleCaptureVariable(
  conversationId: string,
  variableName: string,
  variableValue: string,
  agentVariables: AgentVariable[],
  io?: import('socket.io').Server,
  /** web-106: what the customer just wrote (not saved yet when the tools run). */
  customerText = ''
): Promise<CaptureResult> {
  // Validate variable name exists in agent config
  const varDef = agentVariables.find(
    (v) => v.name.toLowerCase() === variableName.toLowerCase()
  );
  if (!varDef) {
    return {
      success: false,
      message: `Variable '${variableName}' is not defined for this agent.`,
    };
  }

  // Validate enum values
  if (
    varDef.type === 'enum' &&
    varDef.options?.length &&
    !varDef.options.some((o) => o.toLowerCase() === variableValue.toLowerCase())
  ) {
    return {
      success: false,
      message: `Invalid value '${variableValue}' for enum variable '${variableName}'. Allowed: ${varDef.options.join(', ')}`,
    };
  }

  // web-106: a name, email or phone that only a team member wrote is never the customer's
  const kind = identityKindOf(varDef);
  if (kind && (await isTeamOnlyValueIn(conversationId, kind, variableValue, customerText))) {
    return { success: false, message: TEAM_VALUE_REJECTED };
  }

  // Fetch conversation to get captured_variables and contact_id
  const convResult = await query<{
    id: string;
    agent_id: string;
    organization_id: string;
    contact_id: string | null;
    channel: string;
    channel_metadata: Record<string, unknown>;
    captured_variables: Record<string, unknown>;
  }>(
    'SELECT id, agent_id, organization_id, contact_id, channel, channel_metadata, captured_variables FROM conversations WHERE id = $1',
    [conversationId]
  );

  const conv = convResult.rows[0];
  if (!conv) {
    return { success: false, message: 'Conversation not found.' };
  }

  // Update captured_variables
  const updatedVars = { ...(conv.captured_variables ?? {}), [varDef.name]: variableValue };

  await query(
    `UPDATE conversations
     SET captured_variables = $1, updated_at = NOW()
     WHERE id = $2`,
    [JSON.stringify(updatedVars), conversationId]
  );

  // Sync to contact
  await syncVariableToContact(
    conv.organization_id,
    conv.agent_id,
    conv.contact_id,
    conv.channel,
    conv.channel_metadata,
    varDef.name,
    variableValue,
    conversationId,
    varDef.mapsTo
  );

  // Emit WebSocket update
  if (io) {
    io.to(`org:${conv.organization_id}`).emit('variables:update', {
      conversationId,
      contactId: conv.contact_id,
      variables: updatedVars,
    });
  }

  return {
    success: true,
    message: `Variable '${varDef.name}' captured successfully: ${variableValue}`,
  };
}

async function syncVariableToContact(
  orgId: string,
  agentId: string,
  contactId: string | null,
  channel: string,
  channelMetadata: Record<string, unknown>,
  varName: string,
  varValue: string,
  conversationId: string,
  mapsTo?: string
): Promise<void> {
  // Determine which CRM field this variable maps to
  // Priority: explicit mapsTo config > legacy name matching (backward compat)
  const targetField = contactFieldOf(varName, mapsTo);

  if (!contactId) {
    // Auto-create contact
    const phone = channel === 'whatsapp'
      ? (channelMetadata['phone'] as string | undefined) ?? (targetField === 'phone' ? varValue : null)
      : targetField === 'phone' ? varValue : null;

    const result = await query<{ id: string }>(
      `INSERT INTO contacts (organization_id, agent_id, name, phone, email, source_channel, funnel_stage, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'lead', NOW(), NOW())
       RETURNING id`,
      [
        orgId,
        agentId,
        targetField === 'name' ? varValue : null,
        phone,
        targetField === 'email' ? varValue : null,
        channel,
      ]
    );
    const newContactId = result.rows[0]?.id;
    checkContactLimit(orgId, agentId)
      .then((res) => {
        if (!res.allowed) {
          notifyContactLimitReached(orgId, res.current, res.limit, res.demoAgentId).catch((err) =>
            console.error('[contacts] Failed to notify over-limit:', err)
          );
        }
      })
      .catch((err) => console.error('[contacts] Failed to check contact limit:', err));
    if (newContactId) {
      await query(
        'UPDATE conversations SET contact_id = $1 WHERE id = $2',
        [newContactId, conversationId]
      );
    }
    return;
  }

  // Update existing contact
  if (targetField === 'name') {
    await query('UPDATE contacts SET name = $1, updated_at = NOW() WHERE id = $2', [varValue, contactId]);
  } else if (targetField === 'email') {
    await query('UPDATE contacts SET email = $1, updated_at = NOW() WHERE id = $2', [varValue, contactId]);
  } else if (targetField === 'phone') {
    await query('UPDATE contacts SET phone = $1, updated_at = NOW() WHERE id = $2', [varValue, contactId]);
  } else {
    // Custom variable → merge into JSONB
    await query(
      `UPDATE contacts
       SET custom_variables = custom_variables || $1::jsonb, updated_at = NOW()
       WHERE id = $2`,
      [JSON.stringify({ [varName]: varValue }), contactId]
    );
  }
}

/**
 * Convert capture calls extracted from leaked text artifacts into synthetic
 * ToolCall objects so the worker's normal tool loop can process them.
 * Each synthetic call gets a unique ID prefixed with `synthetic_capture_`
 * so it's distinguishable in logs.
 */
export function extractedCapturesToToolCalls(
  extracted: ExtractedCaptureCall[]
): ToolCall[] {
  return extracted.map((e) => ({
    id: `synthetic_capture_${crypto.randomBytes(6).toString('hex')}`,
    name: 'capture_variable',
    arguments: {
      variable_name: e.variableName,
      variable_value: e.variableValue,
    },
  }));
}
