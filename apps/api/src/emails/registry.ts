/**
 * Todos los correos de la plataforma con datos de ejemplo: para la vista previa
 * (`npm run emails:preview`), el envío de prueba (`emails:send-test`) y los tests.
 */
import {
  accountLinkedEmail,
  agentNotificationEmail,
  agentNotificationTestEmail,
  appointmentConfirmedEmail,
  appointmentNewEmail,
  highScoreLeadEmail,
  inboxWaitAlertEmail,
  invitationEmail,
  legalNoticeEmail,
  PLAN_CHANGES_NOTICE_ID,
  newsletterCampaignEmail,
  newsletterConfirmEmail,
  newsletterUnsubscribeUrl,
  orgAccessEmail,
  orgSuspendedEmail,
  passwordResetEmail,
  partnerAppliedEmail,
  partnerApprovedEmail,
  partnerDocumentEmail,
  partnerPayoutEmail,
  partnerRejectedEmail,
  planLimitEmail,
  verifyEmail,
  welcomeEmail,
} from './index';
import { wrapInternalHtml, htmlToText } from './layout';
import { webUrl, APP_PATHS, SITE_PATHS } from './links';
import { buildContactEmail, contactSalesSchema } from '../services/contact-sales.service';
import { buildDocsFeedbackEmail, docsFeedbackSchema } from '../services/docs-feedback.service';
import type { EmailLang, RenderedEmail } from './types';
import { DOC_FEEDBACK_REASONS, partnerInvitePath } from '@gensmart/shared';

export interface RegistryEntry {
  id: string;
  /** Qué correo es, para la lista de la vista previa. */
  label: string;
  recipient: string;
  /** Los internos solo salen en inglés. */
  languages: readonly EmailLang[];
  build: (lang: EmailLang) => RenderedEmail;
}

const BOTH = ['es', 'en'] as const;
const sample = (lang: EmailLang) =>
  lang === 'es'
    ? { name: 'Ana', org: 'Floristería Ana', contact: 'María Gómez', service: 'arreglos para eventos', agent: 'Asistente de ventas', channel: 'WhatsApp', calendar: 'Asesorías', appointment: 'asesoría de eventos', summary: 'Arreglos florales para una boda de 120 invitados: estilo, colores y presupuesto.' }
    : { name: 'Ana', org: 'Ana Florist', contact: 'María Gómez', service: 'event arrangements', agent: 'Sales assistant', channel: 'WhatsApp', calendar: 'Consultations', appointment: 'event planning', summary: 'Flower arrangements for a 120-guest wedding: style, colors and budget.' };

function internal(subject: string, contentHtml: string): RenderedEmail {
  const html = wrapInternalHtml(contentHtml);
  return { subject, html, text: htmlToText(html) };
}

export const EMAIL_REGISTRY: readonly RegistryEntry[] = [
  { id: 'welcome', label: 'Bienvenida', recipient: 'el usuario', languages: BOTH, build: (l) => welcomeEmail({ name: sample(l).name, organizationName: sample(l).org }, l) },
  { id: 'verify-email', label: 'Verificar el correo', recipient: 'el usuario', languages: BOTH, build: (l) => verifyEmail({ name: sample(l).name, token: 'token-de-ejemplo' }, l) },
  { id: 'password-reset', label: 'Recuperar la contraseña', recipient: 'el usuario', languages: BOTH, build: (l) => passwordResetEmail({ name: sample(l).name, token: 'token-de-ejemplo' }, l) },
  { id: 'account-linked', label: 'Vinculamos tu cuenta de Google', recipient: 'el usuario', languages: BOTH, build: (l) => accountLinkedEmail({ name: sample(l).name, provider: 'Google' }, l) },
  { id: 'invitation', label: 'Invitación al equipo', recipient: 'el invitado', languages: BOTH, build: (l) => invitationEmail({ inviterName: 'Carlos', organizationName: sample(l).org, token: 'token-de-ejemplo' }, l) },
  { id: 'org-access', label: 'Acceso de tienda (Tiendanube)', recipient: 'el dueño de la tienda', languages: BOTH, build: (l) => orgAccessEmail({ storeName: sample(l).org, token: 'token-de-ejemplo' }, l) },
  {
    id: 'high-score-lead', label: 'Lead con puntaje alto', recipient: 'los usuarios de la organización', languages: BOTH,
    build: (l) => highScoreLeadEmail({ name: sample(l).name, score: 9, contactName: sample(l).contact, service: sample(l).service, agentName: sample(l).agent, channelLabel: sample(l).channel, conversationId: '00000000-0000-0000-0000-000000000000' }, l),
  },
  {
    id: 'inbox-wait-alert', label: 'Bandeja: conversación esperando (meta de respuesta)', recipient: 'quien la tiene, o owner y admin', languages: BOTH,
    build: (l) => inboxWaitAlertEmail({ name: sample(l).name, waitingMinutes: 34, alertMinutes: 30, contactName: sample(l).contact, agentName: sample(l).agent, channelLabel: sample(l).channel, conversationId: '00000000-0000-0000-0000-000000000000' }, l),
  },
  { id: 'partner-applied', label: 'Solicitud al programa de socios', recipient: 'el usuario que la envió', languages: BOTH, build: (l) => partnerAppliedEmail({ name: sample(l).name }, l) },
  { id: 'partner-approved', label: 'Socio aprobado', recipient: 'el socio', languages: BOTH, build: (l) => partnerApprovedEmail({ name: sample(l).name, code: 'K7M2QX9PRT', link: `https://www.gensmart.co${partnerInvitePath('K7M2QX9PRT', l)}` }, l) },
  { id: 'partner-rejected', label: 'Solicitud de socio rechazada', recipient: 'el socio', languages: BOTH, build: (l) => partnerRejectedEmail({ name: sample(l).name, reason: l === 'es' ? 'Tu sitio todavía no tiene contenido publicado.' : 'Your website has no published content yet.' }, l) },
  { id: 'partner-payout', label: 'Pago de socio registrado', recipient: 'el socio', languages: BOTH, build: (l) => partnerPayoutEmail({ name: sample(l).name, amount: l === 'es' ? 'US$59,25' : '$59.25', date: l === 'es' ? '5 de enero de 2027' : 'January 5, 2027', reference: 'TRX-20270105-001', method: 'wise' }, l) },
  { id: 'partner-document-approved', label: 'Documento de socio aprobado', recipient: 'el socio', languages: BOTH, build: (l) => partnerDocumentEmail({ name: sample(l).name, approved: true, kind: 'tax_form', formType: 'W-8BEN', reason: null }, l) },
  { id: 'partner-document-rejected', label: 'Documento de socio rechazado', recipient: 'el socio', languages: BOTH, build: (l) => partnerDocumentEmail({ name: sample(l).name, approved: false, kind: 'tax_form', formType: 'W-8BEN', reason: l === 'es' ? 'Falta la firma en la parte III.' : 'The signature in Part III is missing.' }, l) },
  { id: 'legal-notice', label: 'Aviso legal: Términos y Privacidad (12 dic. 2026)', recipient: 'el dueño de la organización', languages: BOTH, build: (l) => legalNoticeEmail({ name: sample(l).name }, l) },
  { id: 'legal-notice-plan-changes', label: 'Aviso legal: cambios de plan (15 dic. 2026)', recipient: 'el dueño de la organización', languages: BOTH, build: (l) => legalNoticeEmail({ name: sample(l).name }, l, PLAN_CHANGES_NOTICE_ID) },
  { id: 'plan-limit', label: 'Límite de mensajes (100 %)', recipient: 'los usuarios de la organización', languages: BOTH, build: (l) => planLimitEmail({ name: sample(l).name, organizationName: sample(l).org, used: 1000, limit: 1000 }, l) },
  { id: 'trial-ended', label: 'Prueba terminada', recipient: 'los usuarios de la organización', languages: BOTH, build: (l) => orgSuspendedEmail({ name: sample(l).name, organizationName: sample(l).org, reason: 'trial_expired' }, l) },
  { id: 'subscription-paused', label: 'Suscripción en pausa', recipient: 'los usuarios de la organización', languages: BOTH, build: (l) => orgSuspendedEmail({ name: sample(l).name, organizationName: sample(l).org, reason: 'subscription_cancelled' }, l) },
  {
    id: 'appointment-new', label: 'Cita nueva', recipient: 'calendars.notification_email', languages: BOTH,
    build: (l) => appointmentNewEmail({ location: 'Calle 80 #12-34, consultorio 201', personName: sample(l).contact, service: sample(l).appointment, date: '2026-12-03', time: '15:00', calendarName: sample(l).calendar, phone: '+57 300 123 4567', summary: sample(l).summary }, l),
  },
  {
    id: 'appointment-confirmed', label: 'Cita confirmada', recipient: 'el cliente final', languages: BOTH,
    build: (l) => appointmentConfirmedEmail({ location: 'Calle 80 #12-34, consultorio 201', contactName: 'María', businessName: sample(l).org, service: sample(l).appointment, calendarName: sample(l).calendar, date: '2026-12-03', time: '15:00', startTime: '2026-12-03T20:00:00.000Z', endTime: '2026-12-03T20:30:00.000Z', summary: sample(l).summary }, l),
  },
  {
    id: 'agent-notification', label: 'Contenedor del correo del agente', recipient: 'lo que configura la organización', languages: BOTH,
    build: (l) => agentNotificationEmail({
      subject: l === 'es' ? 'Nuevo pedido de cotización: María Gómez' : 'New quote request: María Gómez',
      bodyHtml: l === 'es'
        ? '<p>María Gómez pidió una cotización para <b>arreglos de boda</b>.</p><p>Teléfono: +57 300 123 4567</p>'
        : '<p>María Gómez asked for a quote for <b>wedding arrangements</b>.</p><p>Phone: +57 300 123 4567</p>',
      agentName: sample(l).agent,
      conversationUrl: webUrl(APP_PATHS.conversation('00000000-0000-0000-0000-000000000000')),
    }, l),
  },
  {
    id: 'agent-notification-test', label: 'Prueba de la herramienta de correo', recipient: 'lo que configura la organización', languages: BOTH,
    build: (l) => agentNotificationTestEmail({ subject: l === 'es' ? 'Nuevo pedido de cotización' : 'New quote request', toolName: 'notify_sales', recipient: 'ventas@example.com', sampleParams: { name: '[Test value for name]' } }, l),
  },
  { id: 'newsletter-confirm', label: 'Newsletter: confirmar la suscripción', recipient: 'quien se suscribió en el blog', languages: BOTH, build: (l) => newsletterConfirmEmail({ token: 'token-de-ejemplo' }, l) },
  {
    id: 'newsletter-campaign', label: 'Newsletter: campaña', recipient: 'los suscriptores confirmados', languages: BOTH,
    build: (l) => newsletterCampaignEmail({
      subject: l === 'es' ? 'Lo nuevo del blog: antes de poner tu agente en vivo' : 'New on the blog: before your agent goes live',
      body: l === 'es'
        ? `## Esta semana\n\nRevisamos **qué probar** antes de abrir el agente a tus clientes.\n\n- Las preguntas que más te hacen\n- Los horarios de tu agenda\n- Cuándo pasa a una persona\n\n¿Te quedan dudas? Escríbenos desde [contacto](${webUrl(SITE_PATHS.contact.es)}).`
        : `## This week\n\nWe go over **what to test** before opening your agent to customers.\n\n- The questions you get the most\n- Your calendar hours\n- When it hands off to a person\n\nQuestions? Write to us from [contact](${webUrl(SITE_PATHS.contact.en)}).`,
      card: {
        title: l === 'es' ? 'Checklist antes de poner tu agente en vivo' : 'Checklist before putting your agent live',
        summary: l === 'es' ? 'Lo que conviene revisar antes de que tu agente atienda a clientes reales.' : 'What to check before your agent talks to real customers.',
        path: SITE_PATHS.blogChecklist[l],
      },
      campaignRef: 'ejemplo1',
      unsubscribeUrl: newsletterUnsubscribeUrl('token-de-ejemplo', l),
    }, l),
  },
  {
    id: 'contact-sales', label: 'Contacto con ventas (interno)', recipient: 'el equipo', languages: ['en'],
    build: () => {
      const { subject, content } = buildContactEmail(contactSalesSchema.parse({
        name: 'María Gómez', email: 'maria@example.com', company: 'Floristería Ana', message: 'Queremos ver el plan para varias sucursales.', type: 'demo', language: 'es',
      }));
      return internal(subject, content);
    },
  },
  {
    id: 'docs-feedback', label: 'Comentarios de docs (interno)', recipient: 'el equipo', languages: ['en'],
    build: () => {
      const { subject, content } = buildDocsFeedbackEmail(docsFeedbackSchema.parse({ page: 'primer-agente', language: 'es', helpful: false, reason: DOC_FEEDBACK_REASONS[0], comment: 'Faltan capturas del paso 3.' }));
      return internal(subject, content);
    },
  },
];
