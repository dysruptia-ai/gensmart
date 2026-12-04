/**
 * web-62: textos del widget del chat web (el que usa el cliente final del negocio). Diccionario chico
 * propio, no `i18n/app`: el widget tiene que pesar poco. Español si el navegador está en español; en
 * cualquier otro caso, inglés. El mensaje de bienvenida y el texto de la burbuja los escribe el negocio
 * y no se traducen. Ningún texto habla de planes, límites, pagos ni de GenSmart (salvo «Funciona con»).
 */

// Subruta: el widget no carga el resto de @gensmart/shared (ni zod)
import { UTM, utmQuery } from '@gensmart/shared/utm';

export type WidgetLang = 'es' | 'en';

const en = {
  virtualAssistant: 'Virtual assistant',
  unavailable: "This chat isn't available right now.",
  closeChat: 'Close chat',
  messages: 'Messages',
  placeholder: 'Type a message…',
  messageLabel: 'Message',
  attachImage: 'Attach an image',
  removeImage: 'Remove image',
  recordVoice: 'Record a voice message',
  stopRecording: 'Stop recording',
  recording: 'Recording voice message',
  voiceReady: 'Voice message',
  send: 'Send',
  sendMessage: 'Send message',
  discard: 'Discard',
  voiceMessage: 'Voice message',
  imageTypeError: 'Only JPEG, PNG, WebP and GIF images can be sent.',
  imageSizeError: 'The image is too large. The maximum is 5 MB.',
  voiceSizeError: 'The voice message is too long. Try a shorter one.',
  micDenied: 'Allow microphone access to send a voice message.',
  notSent: "Didn't send.",
  retry: 'Retry',
  waitRetry: 'Wait a moment and try again.',
  deferred: "We got your message. We'll reply as soon as we can.",
  poweredBy: 'Powered by',
  image: 'Image',
  sentImage: 'Image you sent',
  viewDocument: 'View document',
  defaultWelcome: 'Hello! How can I help you?',
};

export type WidgetTextKey = keyof typeof en;

const es: Record<WidgetTextKey, string> = {
  virtualAssistant: 'Asistente virtual',
  unavailable: 'Este chat no está disponible en este momento.',
  closeChat: 'Cerrar el chat',
  messages: 'Mensajes',
  placeholder: 'Escribe un mensaje…',
  messageLabel: 'Mensaje',
  attachImage: 'Adjuntar una imagen',
  removeImage: 'Quitar la imagen',
  recordVoice: 'Grabar una nota de voz',
  stopRecording: 'Detener la grabación',
  recording: 'Grabando nota de voz',
  voiceReady: 'Nota de voz',
  send: 'Enviar',
  sendMessage: 'Enviar mensaje',
  discard: 'Descartar',
  voiceMessage: 'Nota de voz',
  imageTypeError: 'Solo se pueden enviar imágenes JPEG, PNG, WebP o GIF.',
  imageSizeError: 'La imagen es muy grande. El máximo es 5 MB.',
  voiceSizeError: 'La nota de voz es muy larga. Prueba con una más corta.',
  micDenied: 'Permite el uso del micrófono para enviar una nota de voz.',
  notSent: 'No se envió.',
  retry: 'Reintentar',
  waitRetry: 'Espera un momento y vuelve a intentarlo.',
  deferred: 'Recibimos tu mensaje. Te responderemos lo antes posible.',
  poweredBy: 'Funciona con',
  image: 'Imagen',
  sentImage: 'Imagen que enviaste',
  viewDocument: 'Ver documento',
  defaultWelcome: '¡Hola! ¿En qué te puedo ayudar?',
};

export const WIDGET_TEXT: Record<WidgetLang, Record<WidgetTextKey, string>> = { en, es };

/** Español si el idioma del navegador empieza por `es`; en cualquier otro caso, inglés. */
export function widgetLanguage(navigatorLanguage: string | null | undefined): WidgetLang {
  return (navigatorLanguage ?? '').toLowerCase().startsWith('es') ? 'es' : 'en';
}

/** Portada del sitio en cada idioma (lib/site-routes.ts: home es `/` y `/en`). */
const SITE_HOME: Record<WidgetLang, string> = {
  es: 'https://www.gensmart.co/',
  en: 'https://www.gensmart.co/en',
};

/** Enlace de «Funciona con GenSmart»; `utm_content` solo si llega el slug de la organización. */
export function poweredByUrl(lang: WidgetLang, orgSlug?: string | null): string {
  return `${SITE_HOME[lang]}?${utmQuery({
    source: UTM.widget.source,
    medium: UTM.widget.medium,
    campaign: UTM.widget.campaigns.poweredBy,
    ...(orgSlug ? { content: orgSlug } : {}),
  })}`;
}
