/**
 * web-104: textos de los recordatorios de citas y lectura de la respuesta del cliente. Puro y sin IA: el
 * mismo recordatorio sale siempre igual, y "Confirmo" se reconoce por reglas.
 */
export type ReminderLanguage = 'es' | 'en';

const LOCALE: Record<ReminderLanguage, string> = { es: 'es-CO', en: 'en-US' };
/** Intl usa espacios especiales en "a. m.": se dejan normales. */
const plain = (s: string): string => s.replace(/[\u00a0\u202f]/g, ' ');

/** "jueves 7 de noviembre" / "Thursday, November 7", en la zona del calendario. */
export function appointmentDayLabel(at: Date, tz: string, language: ReminderLanguage): string {
  const text = plain(new Intl.DateTimeFormat(LOCALE[language], { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' }).format(at));
  return language === 'es' ? text.replace(',', '') : text;
}

/** "10:00 a. m." / "10:00 AM". */
export function appointmentTimeLabel(at: Date, tz: string, language: ReminderLanguage): string {
  return plain(new Intl.DateTimeFormat(LOCALE[language], { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(at));
}

/** "hora de Colombia" / "Colombia Time". */
export function appointmentZoneLabel(at: Date, tz: string, language: ReminderLanguage): string {
  const part = new Intl.DateTimeFormat(LOCALE[language], { timeZone: tz, timeZoneName: 'longGeneric' })
    .formatToParts(at)
    .find((p) => p.type === 'timeZoneName')?.value;
  const label = plain(part ?? tz).replace('hora estándar', 'hora').replace(/\s*Standard Time$/, ' Time');
  return label === 'GMT' ? 'UTC' : label;
}

/** Los títulos que pone el agente al agendar ("Appointment — Laura") no dicen de qué es la cita. */
const GENERIC_TITLE_RE = /^\s*(appointment|cita|reserva|booking)\s*(?:$|[—–:-])/i;

/** De qué es la cita: el servicio guardado o el título escrito por una persona; null si no se sabe. */
export function appointmentServiceLabel(a: { service?: string | null; title?: string | null }): string | null {
  const clean = (v: string | null | undefined): string => (v ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const service = clean(a.service);
  if (service) return service;
  const title = clean(a.title);
  return title && !GENERIC_TITLE_RE.test(title) ? title : null;
}

export interface ReminderTextInput {
  /** Solo el primer nombre; null si no se sabe. */
  firstName: string | null;
  service: string | null;
  start: Date;
  tz: string;
  language: ReminderLanguage;
}

/** Títulos de los botones (hasta 20 caracteres en un mensaje interactivo de WhatsApp). */
export const REMINDER_BUTTONS: Record<ReminderLanguage, { confirm: string; change: string }> = {
  es: { confirm: 'Confirmo', change: 'Necesito cambiarla' },
  en: { confirm: 'Confirm', change: 'I need to change it' },
};

/**
 * El recordatorio. `confirmed`: el cliente ya confirmó, no se le vuelve a preguntar. `buttons`: el canal
 * muestra los botones; si no, el texto dice qué responder.
 */
export function reminderText(i: ReminderTextInput, options: { confirmed: boolean; buttons: boolean }): string {
  const day = appointmentDayLabel(i.start, i.tz, i.language);
  const time = `${appointmentTimeLabel(i.start, i.tz, i.language)} (${appointmentZoneLabel(i.start, i.tz, i.language)})`;
  const b = REMINDER_BUTTONS[i.language];
  if (i.language === 'es') {
    const lead = `Hola${i.firstName ? ` ${i.firstName}` : ''}, te recordamos tu cita${i.service ? ` de ${i.service}` : ''} el ${day} a las ${time}.`;
    if (options.confirmed) return `${lead} ¡Te esperamos!`;
    return `${lead} ¿Nos confirmas tu asistencia?${options.buttons ? '' : `\n\nResponde «${b.confirm}» o «${b.change}».`}`;
  }
  const lead = `Hi${i.firstName ? ` ${i.firstName}` : ''}, this is a reminder of your ${i.service ? `${i.service} ` : ''}appointment on ${day} at ${time}.`;
  if (options.confirmed) return `${lead} See you then!`;
  return `${lead} Can you confirm you will attend?${options.buttons ? '' : `\n\nReply “${b.confirm}” or “${b.change}”.`}`;
}

export const CONFIRMED_REPLY: Record<ReminderLanguage, string> = {
  es: '¡Perfecto, te esperamos!',
  en: 'Perfect, see you then!',
};

/** El mensaje cuando el negocio cancela la cita, con los horarios libres que haya (2, 1 o ninguno). */
export function rescheduleOfferText(i: Omit<ReminderTextInput, 'service'>, slots: Date[]): string {
  const day = appointmentDayLabel(i.start, i.tz, i.language);
  const time = appointmentTimeLabel(i.start, i.tz, i.language);
  if (i.language === 'es') {
    const options = slots.map((s) => `el ${appointmentDayLabel(s, i.tz, 'es')} a las ${appointmentTimeLabel(s, i.tz, 'es')}`);
    const ask = options.length ? `¿Te sirve ${options.join(' o ')}?` : 'Escríbenos por aquí y buscamos otro horario.';
    return `Hola${i.firstName ? ` ${i.firstName}` : ''}, tuvimos que cancelar tu cita del ${day} a las ${time}${time.endsWith('.') ? '' : '.'} ${ask}`;
  }
  const options = slots.map((s) => `${appointmentDayLabel(s, i.tz, 'en')} at ${appointmentTimeLabel(s, i.tz, 'en')}`);
  const ask = options.length ? `Would ${options.join(' or ')} work for you?` : 'Reply here and we will find another time.';
  return `Hi${i.firstName ? ` ${i.firstName}` : ''}, we had to cancel your appointment on ${day} at ${time}. ${ask}`;
}

// ── La respuesta del cliente ─────────────────────────────────────────────────

export interface ReminderIntent {
  kind: 'confirm' | 'change';
  /** El mensaje es solo eso: se puede contestar con la línea fija, sin el agente. */
  pure: boolean;
  /** "Sí", "ok", "1"…: solo vale si lo último que recibió el cliente fue el recordatorio. */
  needsReminderLast: boolean;
}

const normalize = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const LEAD = '(?:(?:si|claro|listo|ok|okay|vale|perfecto|dale|hola|buenas|buenos dias|buenas tardes|buenas noches|gracias|yes|sure|hi|hello|great) )*';
const TAIL = '(?: (?:la|mi|the|my|asistencia|cita|attendance|appointment|gracias|muchas|muchisimas|si|yes|thanks|thank you|alli|alla|ahi|estare|nos vemos))*';
const PURE_CONFIRM = new RegExp(
  `^${LEAD}(?:(?:lo |la |les |te |i )?(?:confirmo|confirmamos|confirmado|confirmada|confirmar|confirm|confirmed)|(?:ahi|alla|alli) (?:estare|estaremos)|(?:ill|i will) be there)${TAIL}$`
);
const LEADING_CONFIRM = new RegExp(`^${LEAD}(?:confirmo|confirmamos|confirmado|confirmada|i confirm|confirmed)\\b`);
const GENERIC_YES = /^(?:si+|si claro|claro|claro que si|si senor|si senora|por supuesto|ok|okay|vale|listo|perfecto|de acuerdo|dale|yes|yep|sure|1)(?: (?:gracias|muchas gracias|thanks|thank you))?$/;
const VERB_ES = '(?:cambiar|mover|reagendar|reprogramar|aplazar|posponer|correr)(?:la|lo|me|mela|melo)?';
const CHANGE = new RegExp(
  `^(?:${VERB_ES}|change|change it|reschedule|reschedule it|2)$` +
    `|\\b(?:necesito|quiero|quisiera|puedo|podemos|podria|podriamos|podrian|pueden|me gustaria|tengo que|toca|prefiero)\\b(?: \\w+){0,2} ${VERB_ES}\\b` +
    `|\\b(?:need|want|like|can|could|have)\\b(?: \\w+){0,3} (?:change|reschedule|move)\\b`
);
/** Con una negación o un "pero" no se confirma nada: lo atiende el agente. */
const DOUBT = /\b(?:no|not|cant|cannot|wont|nunca|tampoco|cancelar|cancelo|cancela|cancel|pero|but|todavia|aun|depende|si puedo)\b/;
const HARMLESS_NO = /\b(?:no hay problema|sin problema|no problem|no faltare|no falto)\b/g;

/** Qué quiso decir el cliente con su respuesta al recordatorio; null si no está claro. */
export function reminderReplyIntent(raw: string): ReminderIntent | null {
  if (/^\s*(?:👍|✅|👌)[\u{1F3FB}-\u{1F3FF}\s]*$/u.test(raw)) return { kind: 'confirm', pure: true, needsReminderLast: true };
  const text = normalize(raw).replace(HARMLESS_NO, ' ').replace(/\s+/g, ' ').trim();
  if (!text || text.length > 400) return null;
  if (CHANGE.test(text)) return { kind: 'change', pure: false, needsReminderLast: text === '2' };
  if (DOUBT.test(text)) return null;
  if (PURE_CONFIRM.test(text)) {
    // "¿Confirmado?" es una pregunta
    return raw.includes('?') ? null : { kind: 'confirm', pure: true, needsReminderLast: false };
  }
  if (GENERIC_YES.test(text)) return raw.includes('?') ? null : { kind: 'confirm', pure: true, needsReminderLast: true };
  if (LEADING_CONFIRM.test(text) && !/^[^?]*confirm\w*\s*\?/i.test(raw)) return { kind: 'confirm', pure: false, needsReminderLast: false };
  return null;
}
