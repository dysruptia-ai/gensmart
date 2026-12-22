import crypto from 'crypto';
import { encrypt, decrypt } from '../config/encryption';
import { toWhatsAppText } from './whatsapp-format';
import { markOwnWamid } from './own-wamids';

const META_API_VERSION = 'v22.0';
export const META_BASE_URL = `https://graph.facebook.com/${META_API_VERSION}`;

/** Lo que devuelve un envío: el `wamid` de Meta (null si Meta no lo devolvió). */
export interface WhatsAppSendResult {
  messageId: string | null;
}

/**
 * Error de Graph API al enviar (web-48): el código, título y detalle de Meta, legibles sin parsear el texto.
 * El mensaje conserva el JSON de Meta como antes (lo leen los logs y el respaldo de channelAuthErrorCode).
 */
export class WhatsAppSendError extends Error {
  readonly code: number | null;
  readonly title: string | null;
  readonly details: string | null;
  readonly status: number;

  constructor(label: string, status: number, body: unknown) {
    super(`${label}: ${JSON.stringify(body)}`);
    this.name = 'WhatsAppSendError';
    this.status = status;
    const err = (body as { error?: { code?: unknown; message?: unknown; error_user_title?: unknown; error_data?: { details?: unknown } } } | null)?.error;
    this.code = typeof err?.code === 'number' ? err.code : null;
    this.title =
      typeof err?.error_user_title === 'string' ? err.error_user_title : typeof err?.message === 'string' ? err.message : null;
    this.details = typeof err?.error_data?.details === 'string' ? err.error_data.details : null;
  }
}

/**
 * Modo falso para desarrollo (web-48): con WHATSAPP_FAKE_SEND=true y NODE_ENV distinto de production, los
 * envíos no llaman a Meta y devuelven un wamid falso. En producción se ignora siempre.
 */
export function isWhatsAppFakeSend(): boolean {
  return process.env['WHATSAPP_FAKE_SEND'] === 'true' && process.env['NODE_ENV'] !== 'production';
}

/** Se llama al arrancar: avisa si alguien dejó el modo falso encendido en producción. */
export function warnIfFakeSendInProduction(): void {
  if (process.env['WHATSAPP_FAKE_SEND'] === 'true' && process.env['NODE_ENV'] === 'production') {
    console.warn('[whatsapp] WHATSAPP_FAKE_SEND=true is ignored in production: messages are sent to Meta');
  }
}

/** POST /{phone_number_id}/messages. Lanza WhatsAppSendError si Meta responde con error. */
async function postWhatsAppMessage(
  phoneNumberId: string,
  accessToken: string,
  payload: Record<string, unknown>,
  label: string
): Promise<WhatsAppSendResult> {
  if (isWhatsAppFakeSend()) {
    return { messageId: `wamid.FAKE.${crypto.randomUUID()}` };
  }
  const response = await fetch(`${META_BASE_URL}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new WhatsAppSendError(label, response.status, errorData);
  }
  const data = (await response.json().catch(() => ({}))) as { messages?: Array<{ id?: unknown }> };
  const id = data.messages?.[0]?.id;
  const messageId = typeof id === 'string' && id ? id : null;
  // web-96: los ecos de coexistencia de este envío nunca pausan al agente (ver own-wamids.ts)
  await markOwnWamid(messageId);
  return { messageId };
}

export async function sendTextMessage(
  phoneNumberId: string,
  accessToken: string,
  to: string,
  text: string
): Promise<WhatsAppSendResult> {
  // Meta Cloud API requires phone numbers in format: +1234567890
  const normalizedTo = to.startsWith('+') ? to : `+${to}`;
  return postWhatsAppMessage(
    phoneNumberId,
    accessToken,
    {
      messaging_product: 'whatsapp',
      to: normalizedTo,
      type: 'text',
      // Every text to WhatsApp (all agents and human replies): Markdown → WhatsApp formatting.
      text: { body: toWhatsAppText(text) },
    },
    'WhatsApp API error'
  );
}

/**
 * Send an interactive call-to-action URL button (cta_url) via WhatsApp Cloud API.
 * Meta limits: body 1024 chars, button label 20 chars, https URLs only.
 */
export async function sendCtaUrlMessage(
  phoneNumberId: string,
  accessToken: string,
  to: string,
  bodyText: string,
  buttonText: string,
  url: string
): Promise<WhatsAppSendResult> {
  if (!url.startsWith('https://')) {
    throw new Error('CTA URL must use https');
  }
  const normalizedTo = to.startsWith('+') ? to : `+${to}`;
  return postWhatsAppMessage(
    phoneNumberId,
    accessToken,
    {
      messaging_product: 'whatsapp',
      to: normalizedTo,
      type: 'interactive',
      interactive: {
        type: 'cta_url',
        body: { text: bodyText.slice(0, 1024) },
        action: {
          name: 'cta_url',
          parameters: { display_text: buttonText.slice(0, 20), url },
        },
      },
    },
    'WhatsApp send CTA error'
  );
}

export interface ReplyButton {
  /** Hasta 256 caracteres; vuelve en `interactive.button_reply.id`. */
  id: string;
  /** Hasta 20 caracteres. */
  title: string;
}

/** web-104: el payload de un texto con botones de respuesta rápida (hasta 3; cuerpo de hasta 1024 caracteres). */
export function buildReplyButtonsPayload(to: string, bodyText: string, buttons: ReplyButton[]): Record<string, unknown> {
  return {
    messaging_product: 'whatsapp',
    to: to.startsWith('+') ? to : `+${to}`,
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: bodyText.slice(0, 1024) },
      action: {
        buttons: buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) } })),
      },
    },
  };
}

/** Texto con botones de respuesta rápida: solo dentro de la ventana de 24 h, como cualquier texto libre. */
export async function sendReplyButtonsMessage(
  phoneNumberId: string,
  accessToken: string,
  to: string,
  bodyText: string,
  buttons: ReplyButton[]
): Promise<WhatsAppSendResult> {
  return postWhatsAppMessage(phoneNumberId, accessToken, buildReplyButtonsPayload(to, bodyText, buttons), 'WhatsApp send buttons error');
}

export interface TemplateSendInput {
  name: string;
  language: string;
  parameterFormat: 'NAMED' | 'POSITIONAL';
  /** En NAMED: por nombre. En POSITIONAL: en el orden de las variables ("1", "2"…). */
  params: Array<{ name: string; value: string }>;
}

/** El payload de una plantilla con variables solo en el cuerpo (web-48). */
export function buildTemplatePayload(to: string, input: TemplateSendInput): Record<string, unknown> {
  const normalizedTo = to.startsWith('+') ? to : `+${to}`;
  const named = input.parameterFormat === 'NAMED';
  const parameters = input.params.map((p) =>
    named ? { type: 'text', parameter_name: p.name, text: p.value } : { type: 'text', text: p.value }
  );
  return {
    messaging_product: 'whatsapp',
    to: normalizedTo,
    type: 'template',
    template: {
      name: input.name,
      language: { code: input.language },
      ...(parameters.length ? { components: [{ type: 'body', parameters }] } : {}),
    },
  };
}

/** Envía una plantilla aprobada (fuera de la ventana de 24 h). */
export async function sendTemplateMessage(
  phoneNumberId: string,
  accessToken: string,
  to: string,
  input: TemplateSendInput
): Promise<WhatsAppSendResult> {
  return postWhatsAppMessage(phoneNumberId, accessToken, buildTemplatePayload(to, input), 'WhatsApp send template error');
}

export async function markAsRead(
  phoneNumberId: string,
  accessToken: string,
  messageId: string,
  showTypingIndicator = true
): Promise<void> {
  const url = `${META_BASE_URL}/${phoneNumberId}/messages`;
  await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: messageId,
      // Meta auto-clears the typing indicator after 25s or once we send a reply,
      // whichever comes first. The typical sales flow (buffer + LLM + tools) rarely
      // exceeds 25s, so no mid-flight refresh is implemented — if create_order/
      // Inteliflete calls start regularly running longer, revisit this.
      ...(showTypingIndicator ? { typing_indicator: { type: 'text' } } : {}),
    }),
  }).catch(() => {
    // Non-critical — mark as read failures don't affect message delivery
  });
}

export function verifyWebhookSignature(
  payload: string | Buffer,
  signature: string,
  appSecret: string
): boolean {
  const expectedSignature = crypto
    .createHmac('sha256', appSecret)
    .update(payload)
    .digest('hex');

  const signatureValue = signature.replace('sha256=', '');

  try {
    return crypto.timingSafeEqual(
      Buffer.from(expectedSignature, 'hex'),
      Buffer.from(signatureValue, 'hex')
    );
  } catch {
    return false;
  }
}

export async function getPhoneNumberInfo(
  phoneNumberId: string,
  accessToken: string
): Promise<{ display_phone_number: string; verified_name: string }> {
  const url = `${META_BASE_URL}/${phoneNumberId}?fields=display_phone_number,verified_name`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!response.ok) {
    throw new Error(`Failed to get phone number info: ${response.status}`);
  }

  return response.json() as Promise<{ display_phone_number: string; verified_name: string }>;
}

export async function getWABAAndPhoneNumber(accessToken: string): Promise<{
  wabaId: string;
  phoneNumberId: string;
  displayPhone: string;
}> {
  // Step 1: get WABA accounts linked to this user token
  const wabaRes = await fetch(
    `${META_BASE_URL}/me/whatsapp_business_accounts?fields=id,name,phone_numbers{id,display_phone_number}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (!wabaRes.ok) {
    const err = await wabaRes.json().catch(() => ({}));
    throw new Error(`Failed to fetch WABA accounts: ${JSON.stringify(err)}`);
  }

  const wabaData = await wabaRes.json() as {
    data?: Array<{
      id: string;
      phone_numbers?: { data?: Array<{ id: string; display_phone_number: string }> };
    }>;
  };

  const waba = wabaData.data?.[0];
  if (!waba) throw new Error('No WhatsApp Business Account found for this user');

  const phoneEntry = waba.phone_numbers?.data?.[0];
  if (!phoneEntry) {
    // Fallback: list phone numbers directly from WABA
    const pnRes = await fetch(
      `${META_BASE_URL}/${waba.id}/phone_numbers?fields=id,display_phone_number`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (pnRes.ok) {
      const pnData = await pnRes.json() as { data?: Array<{ id: string; display_phone_number: string }> };
      const pn = pnData.data?.[0];
      if (pn) {
        return { wabaId: waba.id, phoneNumberId: pn.id, displayPhone: pn.display_phone_number };
      }
    }
    throw new Error('No phone number found in WhatsApp Business Account');
  }

  return {
    wabaId: waba.id,
    phoneNumberId: phoneEntry.id,
    displayPhone: phoneEntry.display_phone_number,
  };
}

/**
 * Download media from WhatsApp via Meta Media API.
 * Step 1: GET media URL from media ID
 * Step 2: GET binary content from the temporary URL
 */
export async function downloadMedia(
  mediaId: string,
  accessToken: string
): Promise<{ data: string; mimeType: string }> {
  // Step 1: Get the media URL
  const metaUrl = `${META_BASE_URL}/${mediaId}`;
  const metaRes = await fetch(metaUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!metaRes.ok) {
    const err = await metaRes.json().catch(() => ({}));
    throw new Error(`Failed to get media URL: ${JSON.stringify(err)}`);
  }

  const metaData = await metaRes.json() as {
    url?: string;
    mime_type?: string;
    file_size?: number;
  };

  if (!metaData.url) {
    throw new Error('No URL returned for media');
  }

  const mimeType = metaData.mime_type ?? 'image/jpeg';

  // Only allow image types
  if (!mimeType.startsWith('image/')) {
    throw new Error(`Unsupported media type: ${mimeType}. Only images are supported.`);
  }

  // Reject files > 5MB
  const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
  if (metaData.file_size && metaData.file_size > MAX_IMAGE_SIZE) {
    throw new Error(`Image too large (${Math.round(metaData.file_size / 1024 / 1024)}MB). Max 5MB.`);
  }

  // Step 2: Download the binary data from the temporary URL
  const dataRes = await fetch(metaData.url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!dataRes.ok) {
    throw new Error(`Failed to download media: ${dataRes.status}`);
  }

  const arrayBuffer = await dataRes.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (buffer.length > MAX_IMAGE_SIZE) {
    throw new Error(`Downloaded image too large (${Math.round(buffer.length / 1024 / 1024)}MB). Max 5MB.`);
  }

  const data = buffer.toString('base64');

  return { data, mimeType };
}

/**
 * Download audio from WhatsApp via Meta Media API.
 * Same 2-step process as downloadMedia, but for audio files.
 */
export async function downloadAudio(
  mediaId: string,
  accessToken: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  const metaUrl = `${META_BASE_URL}/${mediaId}`;
  const metaRes = await fetch(metaUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!metaRes.ok) {
    const err = await metaRes.json().catch(() => ({}));
    throw new Error(`Failed to get audio media URL: ${JSON.stringify(err)}`);
  }

  const metaData = await metaRes.json() as {
    url?: string;
    mime_type?: string;
    file_size?: number;
  };

  if (!metaData.url) {
    throw new Error('No URL returned for audio media');
  }

  const mimeType = metaData.mime_type ?? 'audio/ogg';

  if (!mimeType.startsWith('audio/')) {
    throw new Error(`Expected audio media type, got: ${mimeType}`);
  }

  // Whisper API limit: 25MB
  const MAX_AUDIO_SIZE = 25 * 1024 * 1024;
  if (metaData.file_size && metaData.file_size > MAX_AUDIO_SIZE) {
    throw new Error(`Audio too large (${Math.round(metaData.file_size / 1024 / 1024)}MB). Max 25MB.`);
  }

  const dataRes = await fetch(metaData.url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!dataRes.ok) {
    throw new Error(`Failed to download audio: ${dataRes.status}`);
  }

  const arrayBuffer = await dataRes.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (buffer.length > MAX_AUDIO_SIZE) {
    throw new Error(`Downloaded audio too large (${Math.round(buffer.length / 1024 / 1024)}MB). Max 25MB.`);
  }

  return { buffer, mimeType };
}

/**
 * Transcribe audio using OpenAI Whisper API.
 * Accepts audio buffer directly. Auto-detects language.
 */
export async function transcribeAudio(
  audioBuffer: Buffer,
  mimeType: string
): Promise<string> {
  const OpenAI = (await import('openai')).default;
  const client = new OpenAI({ apiKey: process.env['OPENAI_API_KEY'] });

  // Map mimeType to file extension for Whisper
  const extMap: Record<string, string> = {
    'audio/ogg': 'ogg',
    'audio/ogg; codecs=opus': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/mp4; codecs=opus': 'm4a',
    'audio/wav': 'wav',
    'audio/webm': 'webm',
    'audio/webm;codecs=opus': 'webm',
    'audio/webm; codecs=opus': 'webm',
    'audio/flac': 'flac',
  };

  const baseMime = mimeType.split(';')[0]!.trim();
  const ext = extMap[mimeType] ?? extMap[baseMime] ?? 'ogg';

  // OpenAI SDK v4+ accepts File objects
  const file = new File([audioBuffer], `audio.${ext}`, { type: baseMime });

  const response = await client.audio.transcriptions.create({
    model: 'whisper-1',
    file,
  });

  return response.text;
}

/**
 * Resolve the WhatsApp access token for an agent.
 * Priority: agent's stored token > platform system user token.
 */
export async function resolveAccessToken(
  waConfig: Record<string, unknown> | null | undefined
): Promise<string> {
  // 1. Try agent-level token
  if (waConfig?.access_token_encrypted) {
    try {
      return decryptAccessToken(String(waConfig.access_token_encrypted));
    } catch {
      console.warn('[whatsapp] Failed to decrypt agent token, falling back to platform token');
    }
  }

  // 2. Fallback to platform-level token
  const { getWhatsAppToken } = await import('./platform-settings.service');
  const platformToken = await getWhatsAppToken();
  if (!platformToken) {
    throw new Error('No WhatsApp access token available (agent or platform)');
  }
  return platformToken;
}

/**
 * Send an image message via WhatsApp Cloud API.
 * Image must be a publicly accessible HTTPS URL.
 * Meta downloads the image from this URL and delivers it to the recipient.
 */
export async function sendImageMessage(
  phoneNumberId: string,
  accessToken: string,
  to: string,
  imageUrl: string,
  caption?: string
): Promise<WhatsAppSendResult> {
  const normalizedTo = to.startsWith('+') ? to : `+${to}`;

  const payload: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    to: normalizedTo,
    type: 'image',
    image: {
      link: imageUrl,
      ...(caption ? { caption } : {}),
    },
  };

  return postWhatsAppMessage(phoneNumberId, accessToken, payload, 'WhatsApp send image error');
}

/**
 * Send a document (PDF, DOCX, etc.) via WhatsApp Cloud API.
 */
export async function sendDocumentMessage(
  phoneNumberId: string,
  accessToken: string,
  to: string,
  documentUrl: string,
  filename?: string,
  caption?: string
): Promise<WhatsAppSendResult> {
  const normalizedTo = to.startsWith('+') ? to : `+${to}`;

  const payload: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    to: normalizedTo,
    type: 'document',
    document: {
      link: documentUrl,
      ...(filename ? { filename } : {}),
      ...(caption ? { caption } : {}),
    },
  };

  return postWhatsAppMessage(phoneNumberId, accessToken, payload, 'WhatsApp send document error');
}

/**
 * Send a video via WhatsApp Cloud API.
 */
export async function sendVideoMessage(
  phoneNumberId: string,
  accessToken: string,
  to: string,
  videoUrl: string,
  caption?: string
): Promise<WhatsAppSendResult> {
  const normalizedTo = to.startsWith('+') ? to : `+${to}`;

  const payload: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    to: normalizedTo,
    type: 'video',
    video: {
      link: videoUrl,
      ...(caption ? { caption } : {}),
    },
  };

  return postWhatsAppMessage(phoneNumberId, accessToken, payload, 'WhatsApp send video error');
}

export function encryptAccessToken(token: string): string {
  return encrypt(token);
}

export function decryptAccessToken(encryptedToken: string): string {
  return decrypt(encryptedToken);
}
