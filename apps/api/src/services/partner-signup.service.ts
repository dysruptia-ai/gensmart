/**
 * web-65: registro de socio en un solo paso desde /partners.
 * - Con correo y contraseña (`registerPartner`): una sola operación crea el usuario, su organización y la
 *   solicitud `applied` (createAccount, en una transacción), con la verificación de correo de siempre.
 * - Con Google: antes de salir al proveedor, los datos del formulario se guardan aquí con un token corto
 *   (`savePartnerDraft`); el `state` del OAuth lleva solo el token y la solicitud se crea al volver
 *   (social-auth.service, `resolveOAuthIdentity`).
 * - Correo que ya existe: no se crea nada (409 `EMAIL_TAKEN`); la web pide iniciar sesión y prellena Socios.
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { partnerSignupDraftSchema, type PartnerApplicationInput, type PartnerSignupDraft, type PartnerSignupInput } from '@gensmart/shared';
import { sendEmail } from '../config/email';
import { redis } from '../config/redis';
import { partnerAppliedEmail, wrapInternalHtml } from '../emails';
import { CONTACT_RECIPIENT } from './contact-sales.service';
import { createAccount, generateEmailVerificationToken } from './auth.service';
import { sendApplicationEmails, type ApplyDeps } from './partner.service';

/** Los correos de una solicitud (aviso interno y confirmación), como POST /api/partners/apply. */
export const applicationMailer: Pick<ApplyDeps, 'sendInternal' | 'sendConfirmation'> = {
  sendInternal: (mail) => sendEmail({ to: CONTACT_RECIPIENT, subject: mail.subject, html: wrapInternalHtml(mail.html), replyTo: mail.replyTo }),
  sendConfirmation: async (to) => {
    const email = partnerAppliedEmail({ name: to.name }, to.language);
    await sendEmail({ to: to.email, subject: email.subject, html: email.html, text: email.text });
  },
};

const DRAFT_TTL_SECONDS = 15 * 60;
const draftKey = (token: string): string => `partners:signup-draft:${token}`;

/** Lo mínimo de Redis que se usa (permite un doble en los tests). */
export interface DraftStore {
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  getdel(key: string): Promise<string | null>;
}

export function applicationFromDraft(d: PartnerSignupDraft): PartnerApplicationInput {
  return {
    displayName: d.displayName,
    country: d.country,
    website: d.website,
    promotionPlan: d.promotionPlan,
    language: d.language,
    acceptTerms: d.acceptTerms,
  };
}

export type SendVerification = (user: { name: string; email: string; language: string }, token: string) => Promise<unknown>;

export async function registerPartner(
  input: PartnerSignupInput,
  language: 'es' | 'en',
  deps: Pick<ApplyDeps, 'sendInternal' | 'sendConfirmation'> & { sendVerification: SendVerification }
): Promise<{ email: string; code: string }> {
  const created = await createAccount({
    email: input.email,
    name: input.displayName,
    organizationName: input.displayName,
    passwordHash: await bcrypt.hash(input.password, 12),
    passwordSet: true,
    emailVerified: false,
    ref: input.ref,
    language,
    partnerApplication: applicationFromDraft(input),
    timezone: input.timezone,
  });
  // Lo de siempre después de un registro: verificar el correo (sin bloquear la respuesta)
  generateEmailVerificationToken(created.user.id)
    .then((token) => deps.sendVerification({ name: created.user.name, email: created.user.email, language: created.user.language }, token))
    .catch((err) => console.error('[Email] Failed to send verification email:', err instanceof Error ? err.message : 'unknown'));
  await sendApplicationEmails(applicationFromDraft(input), { email: created.user.email, name: created.user.name }, created.partnerCode ?? '', deps);
  return { email: created.user.email, code: created.partnerCode ?? '' };
}

/** Guarda el formulario antes de "Continuar con Google" y devuelve el token (15 min, un solo uso). */
export async function savePartnerDraft(draft: PartnerSignupDraft, store: DraftStore = redis): Promise<string> {
  const token = crypto.randomBytes(24).toString('base64url');
  await store.set(draftKey(token), JSON.stringify(partnerSignupDraftSchema.parse(draft)), 'EX', DRAFT_TTL_SECONDS);
  return token;
}

/** Lo consume (GETDEL). null si venció, ya se usó o no es válido. */
export async function consumePartnerDraft(token: string | undefined, store: DraftStore = redis): Promise<PartnerSignupDraft | null> {
  if (!token || token.length > 100) return null;
  const raw = await store.getdel(draftKey(token));
  if (!raw) return null;
  const parsed = partnerSignupDraftSchema.safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : null;
}
