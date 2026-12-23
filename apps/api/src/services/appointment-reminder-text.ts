/**
 * web-104: textos de los recordatorios de citas y lectura de la respuesta del cliente. Puro y sin IA: el
 * mismo recordatorio sale siempre igual, y "Confirmo" se reconoce por reglas.
 */
import { appointmentPlace } from '../utils/appointment-place';

export type ReminderLanguage = 'es' | 'en';

const LOCALE: Record<ReminderLanguage, string> = { es: 'es-CO', en: 'en-US' };
/** Intl usa espacios especiales en "a. m.": se dejan normales. */
const plain = (s: string): string => s.replace(/[\u00a0\u202f]/g, ' ');

/** "jueves 7 de noviembre" / "Thursday, November 7", en la zona del calendario. */
export function appointmentDayLabel(at: Date, tz: string, language: ReminderLanguage): string {
  const text = plain(new Intl.DateTimeFormat(LOCALE[language], { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' }).format(at));
  return language === 'es' ? text.replace(',', '') : text;
}

/** Cuántos días de calendario faltan en esa zona: 0 = hoy, 1 = mañana. */
function daysAhead(at: Date, now: Date, tz: string): number {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  return Math.round((Date.parse(day.format(at)) - Date.parse(day.format(now))) / 86_400_000);
}

/**
 * web-105: la fecha dentro de una frase, según el día en que sale el mensaje: "hoy", "mañana jueves" o "el
 * viernes 26 de diciembre" ("today", "tomorrow (Thursday)", "on Friday, December 26"). Las plantillas de Meta no la usan: llevan
 * la fecha completa, porque pueden llegar horas después.
 */
export function relativeDayLabel(at: Date, now: Date, tz: string, language: ReminderLanguage): string {
  const days = daysAhead(at, now, tz);
  if (days === 0) return language === 'es' ? 'hoy' : 'today';
  if (days === 1) {
    const weekday = new Intl.DateTimeFormat(LOCALE[language], { timeZone: tz, weekday: 'long' }).format(at);
    return language === 'es' ? `mañana ${weekday}` : `tomorrow (${weekday})`;
  }
  return `${language === 'es' ? 'el' : 'on'} ${appointmentDayLabel(at, tz, language)}`;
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

const oneLine = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\s\p{Cc}]+/gu, ' ').trim() : '');
const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** "Control anual" → "control anual", para seguir una frase; las siglas ("PRP facial") quedan igual. */
const lowerFirst = (text: string): string => (/^\p{Lu}(?:\p{Ll}|\s)/u.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

/** Palabras que no dicen de qué es la cita. */
const NO_SERVICE_RE = /^(?:citas?|reserva|appointments?|booking|null|none|n\/a|undefined)$/i;

/**
 * web-105: el servicio como se guarda y se lee en "tu cita de {servicio}": una línea, sin "cita de" ni "una"
 * delante. Null si no dice nada.
 */
export function cleanAppointmentService(value: unknown): string | null {
  const text = oneLine(value)
    .replace(/^(?:una?\s+|an?\s+)?(?:cita\s+(?:de|para)|appointment\s+for)\s+/i, '')
    .replace(/^(?:una?|an)\s+/i, '')
    .replace(/\s+appointment$/i, '')
    .replace(/[\s.,;:]+$/, '')
    .slice(0, 200)
    .trim();
  return text && !NO_SERVICE_RE.test(text) ? text : null;
}

/**
 * web-105: el título de una cita que agenda el agente: "Valoración — Laura". Sin servicio, "Cita — Laura" o
 * "Appointment — Laura"; sin nombre, solo la primera parte. Siempre cabe en `appointments.title`.
 */
export function appointmentTitle(i: { service?: string | null; serviceLabel?: string | null; personName?: string | null; language: ReminderLanguage }): string {
  const service = cleanAppointmentService(i.service) ?? cleanAppointmentService(i.serviceLabel) ?? (i.language === 'es' ? 'Cita' : 'Appointment');
  const head = cut(service.charAt(0).toLocaleUpperCase(i.language) + service.slice(1), 120);
  const name = cut(oneLine(i.personName), 100);
  return name ? `${head} — ${name}` : head;
}

/** Los títulos sin servicio que pone el agente ("Cita — Laura", "Appointment — Laura") no dicen de qué es la cita. */
const GENERIC_TITLE_RE = /^\s*(appointment|cita|reserva|booking)\s*(?:$|[—–:-])/i;

/**
 * De qué es la cita: el servicio que dijo el agente, el título escrito por una persona o, por defecto, lo que se
 * agenda en su calendario; null si no se sabe. Va dentro de una frase ("tu cita de …"). La usan el recordatorio, la plantilla y la oferta de reagendar.
 */
export function appointmentServiceLabel(a: {
  service?: string | null;
  service_label?: string | null;
  title?: string | null;
  contact_name?: string | null;
}): string | null {
  const service = cleanAppointmentService(a.service);
  if (service) return cut(service, 120);
  const label = cleanAppointmentService(a.service_label);
  const byDefault = label && cut(label, 120);
  const title = oneLine(a.title);
  if (!title || GENERIC_TITLE_RE.test(title)) return byDefault;
  // "Valoración — Laura" con "valoración" en el calendario: lo puso el agente, sin otro servicio
  if (byDefault && title.toLowerCase().startsWith(`${byDefault.toLowerCase()} — `)) return byDefault;
  // "Valoración — Laura": el nombre del cliente no es parte del servicio
  const dash = title.lastIndexOf(' — ');
  const name = oneLine(a.contact_name).toLowerCase();
  const named = dash > 0 && !!name && name.startsWith(title.slice(dash + 3).toLowerCase());
  return cut(lowerFirst(named ? title.slice(0, dash) : title), 120);
}

export interface ReminderTextInput {
  /** Solo el primer nombre; null si no se sabe. */
  firstName: string | null;
  service: string | null;
  /** web-105: dirección o enlace de la cita (`calendars.location`). */
  location?: string | null;
  start: Date;
  tz: string;
  language: ReminderLanguage;
  /** Cuándo sale el mensaje: decide si la cita es "hoy" o "mañana". */
  now: Date;
}

/** Títulos de los botones (hasta 20 caracteres en un mensaje interactivo de WhatsApp). */
export const REMINDER_BUTTONS: Record<ReminderLanguage, { confirm: string; change: string }> = {
  es: { confirm: 'Confirmo', change: 'Necesito cambiarla' },
  en: { confirm: 'Confirm', change: 'I need to change it' },
};

/** " en Calle 80 #12-34" detrás de la hora; vacío si es un enlace o no hay nada. */
function addressPart(i: Pick<ReminderTextInput, 'location' | 'language'>): string {
  const place = appointmentPlace(i.location);
  return place?.kind === 'address' ? ` ${i.language === 'es' ? 'en' : 'at'} ${place.text}` : '';
}

/** " Enlace: https://…", sin punto detrás para que no se pegue a la URL. */
function linkPart(i: Pick<ReminderTextInput, 'location' | 'language'>): string {
  const place = appointmentPlace(i.location);
  return place?.kind === 'link' ? ` ${i.language === 'es' ? 'Enlace' : 'Link'}: ${place.url}` : '';
}

/**
 * El recordatorio. `confirmed`: el cliente ya confirmó, no se le vuelve a preguntar. `buttons`: el canal
 * muestra los botones; si no, el texto dice qué responder.
 */
export function reminderText(i: ReminderTextInput, options: { confirmed: boolean; buttons: boolean }): string {
  const day = relativeDayLabel(i.start, i.now, i.tz, i.language);
  const time = `${appointmentTimeLabel(i.start, i.tz, i.language)} (${appointmentZoneLabel(i.start, i.tz, i.language)})${addressPart(i)}`;
  const link = linkPart(i);
  const b = REMINDER_BUTTONS[i.language];
  if (i.language === 'es') {
    const lead = `Hola${i.firstName ? ` ${i.firstName}` : ''}, te recordamos tu cita${i.service ? ` de ${i.service}` : ''} ${day} a las ${time}.${link}`;
    if (options.confirmed) return `${lead} ¡Te esperamos!`;
    return `${lead} ¿Nos confirmas tu asistencia?${options.buttons ? '' : `\n\nResponde «${b.confirm}» o «${b.change}».`}`;
  }
  const lead = `Hi${i.firstName ? ` ${i.firstName}` : ''}, this is a reminder of your ${i.service ? `${i.service} ` : ''}appointment ${day} at ${time}.${link}`;
  if (options.confirmed) return `${lead} See you then!`;
  return `${lead} Can you confirm you will attend?${options.buttons ? '' : `\n\nReply “${b.confirm}” or “${b.change}”.`}`;
}

export const CONFIRMED_REPLY: Record<ReminderLanguage, string> = {
  es: '¡Perfecto, te esperamos!',
  en: 'Perfect, see you then!',
};

/** El mensaje cuando el negocio cancela la cita, con los horarios libres que haya (2, 1 o ninguno). */
export function rescheduleOfferText(i: ReminderTextInput, slots: Date[]): string {
  const day = relativeDayLabel(i.start, i.now, i.tz, i.language);
  const time = `${appointmentTimeLabel(i.start, i.tz, i.language)}${addressPart(i)}`;
  // El enlace es el de los horarios que se ofrecen, no el de la cita cancelada: va al final
  const link = slots.length ? linkPart(i) : '';
  if (i.language === 'es') {
    const options = slots.map((s) => `${relativeDayLabel(s, i.now, i.tz, 'es')} a las ${appointmentTimeLabel(s, i.tz, 'es')}`);
    const ask = options.length ? `¿Te sirve ${options.join(' o ')}?` : 'Escríbenos por aquí y buscamos otro horario.';
    return `Hola${i.firstName ? ` ${i.firstName}` : ''}, lo sentimos: tuvimos que cancelar tu cita${i.service ? ` de ${i.service}` : ''} ${day.startsWith('el ') ? `d${day}` : `de ${day}`} a las ${time}${time.endsWith('.') ? '' : '.'} ${ask}${link}`;
  }
  const options = slots.map((s) => `${relativeDayLabel(s, i.now, i.tz, 'en').replace(/^on /, '')} at ${appointmentTimeLabel(s, i.tz, 'en')}`);
  const ask = options.length ? `Would ${options.join(' or ')} work for you?` : 'Reply here and we will find another time.';
  return `Hi${i.firstName ? ` ${i.firstName}` : ''}, we're sorry: we had to cancel your ${i.service ? `${i.service} ` : ''}appointment ${day} at ${time}. ${ask}${link}`;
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
