/**
 * web-105: agendar una cita desde el agente (`book_appointment`), en un solo lugar para el worker de mensajes y
 * la vista previa. En la vista previa la cita se crea igual (la persona prueba de punta a punta), pero sin
 * contacto ni conversación, sin topes, sin resumen y sin correos.
 */
import { notRevokedSql } from './team-messages';
import { query } from '../config/database';
import { redis } from '../config/redis';
import {
  BOOKING_LIMITS,
  bookingCalendarKey,
  bookingConversationKey,
  confirmationEmailKey,
  isOverLimit,
} from '../utils/booking-limits';
import type { EmailLang } from '../emails';
import { appointmentTitle, cleanAppointmentService } from './appointment-reminder-text';
import { createAppointment } from './appointment.service';
import { localTimeToUTC, pickAllowedCalendarId } from './calendar.service';
import { getOrgOwnerLanguage } from './email-language.service';
import { orgDecisionLanguage } from './proactive-followup.service';

const LIMIT_REACHED = 'Booking limit reached for now. Please try again later or contact the business directly.';

export interface BookAppointmentInput {
  organizationId: string;
  agentId: string;
  /** Null en la vista previa. */
  conversationId: string | null;
  /** Calendarios configurados en la herramienta de agenda: el modelo no puede usar otros. */
  calendarIds: string[];
  args: Record<string, unknown>;
}

interface BookingCalendar {
  name: string;
  slot_duration: number | null;
  timezone: string | null;
  notification_email: string | null;
  service_label: string | null;
  location: string | null;
  org_name: string | null;
}

/** Agenda la cita y devuelve el resultado para el modelo (en inglés, como las demás herramientas). */
export async function bookAppointment(input: BookAppointmentInput): Promise<string> {
  const { organizationId, conversationId, calendarIds, args } = input;
  const date = String(args['date'] ?? '');
  const time = String(args['time'] ?? '');
  const personName = String(args['name'] ?? '').trim();
  if (!date || !time) return 'Please provide both date and time for the appointment.';

  const choice = pickAllowedCalendarId(String(args['calendar_id'] ?? ''), calendarIds);
  if (!choice.ok) {
    return choice.reason === 'none'
      ? 'No calendar configured for this agent.'
      : `The calendar_id provided is not valid for this agent. Valid calendar_id values: ${calendarIds.join(', ')}.`;
  }
  const calendarId = choice.calendarId;

  try {
    const calendar = (
      await query<BookingCalendar>(
        `SELECT c.name, c.slot_duration, c.timezone, c.notification_email, c.service_label, c.location, o.name AS org_name
         FROM calendars c JOIN organizations o ON o.id = c.organization_id
         WHERE c.id = $1 AND c.organization_id = $2`,
        [calendarId, organizationId]
      )
    ).rows[0];

    // web-77: la cita guarda contacto, conversación y agente (para la Agenda y la exportación)
    const conversation = conversationId
      ? (
          await query<{ contact_id: string | null; agent_id: string | null }>(
            'SELECT contact_id, agent_id FROM conversations WHERE id = $1 AND organization_id = $2',
            [conversationId, organizationId]
          )
        ).rows[0]
      : undefined;
    const agentId = conversationId ? (conversation?.agent_id ?? null) : input.agentId;

    if (conversationId && (await overBookingLimits(conversationId, calendarId))) return LIMIT_REACHED;

    // Hora local del calendario → UTC
    const start = localTimeToUTC(date, time, calendar?.timezone || 'UTC');
    const startTime = start.toISOString();
    const endTime = new Date(start.getTime() + (calendar?.slot_duration ?? 30) * 60_000).toISOString();

    // En la cita se guarda solo lo que dijo el agente: lo del calendario es un valor por defecto
    const service = cleanAppointmentService(args['service']);
    const serviceLabel = cleanAppointmentService(calendar?.service_label);
    // El idioma de los recordatorios: español si lo usan la organización o el agente
    const language = await orgDecisionLanguage(organizationId, agentId ?? input.agentId);
    // Antes de crear la cita: se guarda como su descripción y va en los correos
    const summary = conversationId ? await meetingSummary(conversationId) : null;

    await createAppointment(organizationId, {
      calendarId,
      contactId: conversation?.contact_id ?? null,
      conversationId,
      agentId,
      title: appointmentTitle({ service, serviceLabel, personName, language }),
      description: summary,
      startTime,
      endTime,
      service,
    });

    if (conversationId && calendar) {
      await sendBookingEmails({ organizationId, conversationId, calendar, args, date, time, startTime, endTime, personName, service: service ?? serviceLabel, summary, language });
    }
    return `Appointment confirmed for ${date} at ${time}. We look forward to seeing you${personName ? `, ${personName}` : ''}!`;
  } catch (err) {
    return `Could not book the appointment: ${(err as Error).message}. Please choose another slot.`;
  }
}

/** Suma uno al contador; null si Redis no responde (la reserva se permite, como en los demás topes). */
async function bumpCounter(key: string, windowSeconds: number): Promise<number | null> {
  try {
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, windowSeconds);
    return count;
  } catch {
    console.warn('[booking] Rate limit unavailable (Redis error): booking allowed');
    return null;
  }
}

/** Cada reserva puede enviar un correo a una dirección que escribió el cliente: por eso los topes. */
async function overBookingLimits(conversationId: string, calendarId: string): Promise<boolean> {
  const { perConversation, perCalendar } = BOOKING_LIMITS;
  const byConversation = await bumpCounter(bookingConversationKey(conversationId), perConversation.windowSeconds);
  if (byConversation !== null && isOverLimit(byConversation, perConversation.max)) return true;
  const byCalendar = await bumpCounter(bookingCalendarKey(calendarId), perCalendar.windowSeconds);
  return byCalendar !== null && isOverLimit(byCalendar, perCalendar.max);
}

/** De qué se va a hablar, en el idioma de la conversación. Sin resumen, la cita se agenda igual. */
async function meetingSummary(conversationId: string): Promise<string | null> {
  try {
    const messages = await query<{ role: string; content: string }>(
      `SELECT role, content FROM messages
       WHERE conversation_id = $1 AND role IN ('user', 'assistant', 'human') AND ${notRevokedSql()}
       ORDER BY created_at DESC LIMIT 20`,
      [conversationId]
    );
    if (messages.rows.length === 0) return null;
    const transcript = messages.rows
      .reverse()
      .map((m) => `${m.role === 'user' ? 'Customer' : m.role === 'human' ? 'Team member' : 'Agent'}: ${m.content}`)
      .join('\n');
    const { chat } = await import('./llm.service');
    const response = await chat({
      provider: 'openai',
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'user',
          content: `Based on this conversation, write a brief 2-3 sentence summary of what this upcoming meeting will be about. Focus on the customer's needs, interests, and any specific topics they want to discuss. "Team member" lines were written by a person from the business, not by the customer: never present that person's name or details as the customer's. Write in the same language the conversation was held in.\n\nConversation:\n${transcript}\n\nMeeting summary:`,
        },
      ],
      temperature: 0.3,
      maxTokens: 150,
    });
    return response.content.trim() || null;
  } catch (err) {
    console.error('[booking] Failed to generate meeting summary:', (err as Error).message);
    return null;
  }
}

interface BookingEmailInput {
  organizationId: string;
  conversationId: string;
  calendar: BookingCalendar;
  args: Record<string, unknown>;
  date: string;
  time: string;
  startTime: string;
  endTime: string;
  personName: string;
  service: string | null;
  summary: string | null;
  language: EmailLang;
}

const customerWord = (lang: EmailLang): string => (lang === 'es' ? 'Cliente' : 'Customer');

/** El aviso al negocio y la confirmación al cliente. Nunca lanza: la cita ya está agendada. */
async function sendBookingEmails(b: BookingEmailInput): Promise<void> {
  const { calendar, date, time, service, summary } = b;
  // En una organización en español, el aviso va en español; si no, en el idioma del dueño
  const businessLanguage: EmailLang = b.language === 'es' ? 'es' : await getOrgOwnerLanguage(b.organizationId);
  const asked = b.args['customer_language'];
  const customerLanguage: EmailLang = asked === 'es' || asked === 'en' ? asked : businessLanguage;
  const { sendRendered } = await import('../config/email');
  const { appointmentNewEmail, appointmentConfirmedEmail } = await import('../emails');

  try {
    if (calendar.notification_email) {
      await sendRendered(
        calendar.notification_email,
        appointmentNewEmail(
          {
            personName: b.personName || customerWord(businessLanguage),
            service,
            location: calendar.location,
            date,
            time,
            calendarName: calendar.name,
            phone: b.args['phone'] ? String(b.args['phone']) : null,
            summary,
          },
          businessLanguage
        )
      );
    }
  } catch (err) {
    console.error('[booking] Failed to send appointment notification email:', (err as Error).message);
  }

  try {
    const contact = (
      await query<{ email: string | null; name: string | null }>(
        `SELECT co.email, co.name FROM contacts co
         JOIN conversations cv ON cv.contact_id = co.id
         WHERE cv.id = $1 AND cv.organization_id = $2`,
        [b.conversationId, b.organizationId]
      )
    ).rows[0];
    if (!contact?.email) return;
    // At most 3 confirmation emails per address per 24h (key built from a hash of the address)
    const limit = BOOKING_LIMITS.confirmationEmailPerAddress;
    const count = await bumpCounter(confirmationEmailKey(contact.email), limit.windowSeconds);
    if (count !== null && isOverLimit(count, limit.max)) {
      console.warn('[booking] Confirmation email limit reached for an address: booking kept, email not sent');
      return;
    }
    await sendRendered(
      contact.email,
      appointmentConfirmedEmail(
        {
          contactName: contact.name || b.personName || customerWord(customerLanguage),
          businessName: calendar.org_name || calendar.name,
          service,
          location: calendar.location,
          calendarName: calendar.name,
          date,
          time,
          startTime: b.startTime,
          endTime: b.endTime,
          summary,
        },
        customerLanguage
      )
    );
  } catch (err) {
    console.error('[booking] Failed to send user confirmation email:', (err as Error).message);
  }
}
