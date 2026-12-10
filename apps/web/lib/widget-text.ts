/**
 * web-62: textos del widget del chat web (el que usa el cliente final del negocio). Diccionario chico
 * propio, no `i18n/app`: el widget tiene que pesar poco. Español si el navegador está en español; en
 * cualquier otro caso, inglés. El mensaje de bienvenida y el texto de la burbuja los escribe el negocio
 * y no se traducen. Ningún texto habla de planes, límites, pagos ni de GenSmart, con dos excepciones:
 * «Funciona con» y, desde web-70, el enlace a la política de privacidad de GenSmart del aviso de IA
 * (`aiNotice`), que es obligatorio y sale siempre, aunque «Funciona con GenSmart» esté quitado.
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
  team: 'Team',
  handoffIntro: "I'm passing you to the team.",
  handoffTwoPaths: "We'll write to you here as soon as someone is available. If you prefer, continue on WhatsApp.",
  teamJoined: 'A person from the team is now helping you.',
  assistantBack: 'The assistant is helping you again.',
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
  team: 'Equipo',
  handoffIntro: 'Te paso con el equipo.',
  handoffTwoPaths: 'Te escribimos por aquí en cuanto alguien esté disponible. Si prefieres, sigue por WhatsApp.',
  teamJoined: 'Ahora te atiende una persona del equipo.',
  assistantBack: 'Te atiende de nuevo el asistente.',
};

export const WIDGET_TEXT: Record<WidgetLang, Record<WidgetTextKey, string>> = { en, es };

/**
 * El idioma del marco del widget. web-77: manda el que trae la config (el del agente o, si no tiene, el de
 * la organización), para que el marco hable como el agente. Solo con una config vieja en caché, sin
 * `language`, se usa el del navegador: español si empieza por `es`; si no, inglés.
 */
export function widgetLanguage(navigatorLanguage: string | null | undefined, configLanguage?: string | null): WidgetLang {
  if (configLanguage === 'es' || configLanguage === 'en') return configLanguage;
  return (navigatorLanguage ?? '').toLowerCase().startsWith('es') ? 'es' : 'en';
}

// ── web-77: quién atiende (agente o persona del equipo) ───────────────────────────────────────────

/** Persona del equipo tal como la ve el cliente: nombre de pila (o nada) e iniciales. */
export interface WidgetTeamSender {
  name: string | null;
  initials: string;
}

/** «Genner · Equipo», o solo «Equipo» si no hay nombre. */
export function teamSenderLabel(lang: WidgetLang, sender: WidgetTeamSender | null | undefined): string {
  const team = WIDGET_TEXT[lang].team;
  const name = sender?.name?.trim();
  return name ? `${name} · ${team}` : team;
}

/** Línea del sistema que va ANTES del mensaje `index`: al pasar del agente al equipo y de vuelta. */
export type WidgetSystemLine = 'teamJoined' | 'assistantBack';

/**
 * Recorre los roles del chat y dice dónde va una línea del sistema: «Ahora te atiende una persona del
 * equipo» antes del primer mensaje del equipo de cada tramo, y «Te atiende de nuevo el asistente» antes
 * del primer mensaje del agente después de un tramo del equipo. Los mensajes del cliente y los avisos
 * locales no cambian quién atiende.
 */
export function widgetSystemLines(roles: readonly string[]): Map<number, WidgetSystemLine> {
  const out = new Map<number, WidgetSystemLine>();
  let speaker: 'assistant' | 'human' = 'assistant';
  roles.forEach((role, i) => {
    if (role === 'human' && speaker !== 'human') {
      out.set(i, 'teamJoined');
      speaker = 'human';
    } else if (role === 'assistant' && speaker === 'human') {
      out.set(i, 'assistantBack');
      speaker = 'assistant';
    }
  });
  return out;
}

/** web-77: el texto de la tarjeta de derivación lo pone el widget (no el modelo) en su idioma. */
export function handoffCardText(lang: WidgetLang, hasWhatsApp: boolean): string[] {
  const t = WIDGET_TEXT[lang];
  return hasWhatsApp ? [t.handoffIntro, t.handoffTwoPaths] : [t.handoffIntro];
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

// ── web-70: aviso de IA (antes del primer mensaje, no se puede cerrar ni apagar) ─────────────────

/** Política de privacidad de GenSmart en cada idioma, sin UTM. */
export const GENSMART_PRIVACY_URL: Record<WidgetLang, string> = {
  es: 'https://www.gensmart.co/legal/politica-de-privacidad',
  en: 'https://www.gensmart.co/en/legal/privacy-policy',
};

/** Un trozo del aviso: texto, o texto con enlace (se abre en otra pestaña). */
/**
 * web-75: ¿se pinta el aviso de IA? Solo se oculta con `show_ai_notice === false` (el cliente lo apagó);
 * una config vieja en caché, sin la clave, lo sigue mostrando.
 */
export function showAiNotice(config: { show_ai_notice?: unknown }): boolean {
  return config.show_ai_notice !== false;
}

export type AiNoticeSegment = { text: string; href?: string };

export interface AiNoticeInput {
  /** Nombre de la organización; si falta (caché o API vieja), el aviso sale sin «de {empresa}». */
  orgName?: string | null;
  /** Solo si el chat acepta notas de voz. */
  voice: boolean;
  /** Ya validada por la API (`https://` o `http://`). */
  privacyUrl?: string | null;
  privacyContact?: string | null;
}

/**
 * Los párrafos del aviso de IA, cada uno como una lista de trozos. El texto es el de los Términos
 * (Anexo A) y el equipo legal: no se cambia sin ellos.
 */
export function aiNotice(lang: WidgetLang, input: AiNoticeInput): AiNoticeSegment[][] {
  const org = input.orgName?.trim() || null;
  const privacyUrl = input.privacyUrl?.trim() || null;
  const contact = input.privacyContact?.trim() || null;
  const gensmart = GENSMART_PRIVACY_URL[lang];
  const out: AiNoticeSegment[][] = [];

  if (lang === 'es') {
    out.push([
      {
        text:
          `Estás hablando con un asistente de inteligencia artificial${org ? ` de ${org}` : ''}. ` +
          'Guardamos esta conversación y la procesan proveedores tecnológicos externos para responderte. ' +
          'Al continuar, aceptas este tratamiento.',
      },
    ]);
    if (input.voice) {
      out.push([{ text: 'Si envías una nota de voz, la transcribiremos de forma automática con un proveedor externo para entender tu mensaje.' }]);
    }
    out.push(
      privacyUrl
        ? [
            { text: 'Más información en la ' },
            { text: `política de privacidad ${org ? `de ${org}` : 'del negocio'}`, href: privacyUrl },
            { text: ' y en la ' },
            { text: 'de GenSmart', href: gensmart },
            { text: '.' },
          ]
        : [{ text: 'Más información en la ' }, { text: 'política de privacidad de GenSmart', href: gensmart }, { text: '.' }]
    );
    if (contact) out.push([{ text: `Si prefieres hablar con una persona, escríbenos a ${contact}.` }]);
    return out;
  }

  out.push([
    {
      text:
        `You are chatting with an artificial intelligence assistant${org ? ` for ${org}` : ''}. ` +
        'We store this conversation and it is processed by third-party technology providers so we can reply to you. ' +
        'By continuing, you accept this processing.',
    },
  ]);
  if (input.voice) {
    out.push([{ text: 'If you send a voice message, we will automatically transcribe it with a third-party provider to understand your message.' }]);
  }
  out.push(
    privacyUrl
      ? [
          { text: 'More information in ' },
          { text: org ? `${org}'s privacy policy` : "the business's privacy policy", href: privacyUrl },
          { text: ' and ' },
          { text: "GenSmart's", href: gensmart },
          { text: '.' },
        ]
      : [{ text: 'More information in ' }, { text: "GenSmart's privacy policy", href: gensmart }, { text: '.' }]
  );
  if (contact) out.push([{ text: `If you prefer to talk to a person, contact us at ${contact}.` }]);
  return out;
}

/** El aviso como texto plano (pruebas y lectores). */
export function aiNoticeText(lang: WidgetLang, input: AiNoticeInput): string {
  return aiNotice(lang, input)
    .map((p) => p.map((s) => s.text).join(''))
    .join('\n');
}
