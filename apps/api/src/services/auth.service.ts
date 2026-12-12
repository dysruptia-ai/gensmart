import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { revokeAllUserSessions, revokeSession } from './session-revocation';
import { insertPartnerApplication, resolveReferralPartner } from './partner.service';
import { partnerSessionInfo, type PartnerSessionInfo } from './partner-plan.service';
import bcrypt from 'bcryptjs';
import speakeasy from 'speakeasy';
import qrcode from 'qrcode';
import { query, getClient } from '../config/database';
import { syncSubAccountsFromParent } from './billing-family.service';
import { redis } from '../config/redis';
import { encrypt, decrypt } from '../config/encryption';
import {
  generateAccessToken,
  generateRefreshToken,
  generateTempToken,
  verifyTempToken,
  verifyRefreshToken,
} from '../config/jwt';
import {
  sendWelcomeEmail,
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendOrgAccessEmail,
} from '../config/email';
import { AppError } from '../middleware/errorHandler';
import { CHRISTMAS_PROMO, TERMS_VERSION, acceptPromoCode, type PartnerApplicationInput } from '@gensmart/shared';
import { env } from '../config/env';
import { pickSessionMembership } from './access-rules';
import { isRemovedMemberLogin, forgetRemovedMember } from './removed-member-login.service';
import { resolveEffectiveRole } from '../middleware/effective-role';
import { getSettingValue } from './platform-settings.service';
import { resolveWelcomeStatus, WELCOME_SURVEY_COLUMNS, type WelcomeSurveyFlagsRow } from './welcome-survey.service';
import type { WelcomeSurveyStatus } from '@gensmart/shared';
import {
  ATTEMPT_LIMITS,
  buildAttemptKey,
  clearFailures,
  failureCount,
  guardPasswordCheck,
  isBlocked,
  recordFailure,
} from './attempt-limiter';
import { saveGaClientId } from './ga4-purchase.service';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    name: string;
    role: string;
    orgId: string;
    orgName: string;
    orgIsSuspended: boolean;
    orgTrialEndsAt: string | null;
    totpEnabled: boolean;
    language: string;
    isSuperAdmin: boolean;
    /** Cuestionario de bienvenida (web-37): la web decide con esto si manda a /welcome al ingresar. */
    welcomeSurvey: WelcomeSurveyStatus;
    /** web-65: socio (destino al entrar y aviso tranquilo). null si no pidió unirse. */
    partner: PartnerSessionInfo | null;
  };
}

export interface TwoFactorRequired {
  requires2FA: true;
  tempToken: string;
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: string;
  organization_id: string;
  password_hash: string;
  totp_enabled: boolean;
  totp_secret_encrypted: string | null;
  last_login_at: string | null;
  language: string;
  is_super_admin: boolean;
  email_verified: boolean;
}

export interface OrgRow extends Partial<WelcomeSurveyFlagsRow> {
  id: string;
  name: string;
  is_suspended: boolean;
  trial_ends_at: string | null;
}

export const SESSION_ORG_SQL = `SELECT id, name, is_suspended, trial_ends_at, ${WELCOME_SURVEY_COLUMNS} FROM organizations WHERE id = $1`;

interface RefreshTokenRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  used: boolean;
}

interface BackupCodeRow {
  id: string;
  code_hash: string;
  used: boolean;
}

/**
 * Dummy bcrypt hash (cost 12, the same as real users) of a random value nobody knows. It is NOT a
 * credential: login compares against it when the email does not exist, so unknown emails take as long
 * to answer as known ones.
 */
const DUMMY_PASSWORD_HASH = '$2a$12$YLq4uYJCenDMzoRwIB2mv.Sl67J5yF68oLfQs3TA2eQawtz2rdVuK';

/** Falls back to this if the admin setting is missing (should not happen — seeded by migration 065). */
const DEFAULT_TRIAL_DURATION_DAYS = 15;

/** Días de prueba de la configuración (`trial_duration_days`); web-79: también los muestra la invitación del socio. */
export async function getTrialDurationDays(): Promise<number> {
  try {
    const raw = await getSettingValue('trial_duration_days');
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TRIAL_DURATION_DAYS;
  } catch {
    return DEFAULT_TRIAL_DURATION_DAYS;
  }
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function generateRandomCode(length = 8): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let code = '';
  const bytes = crypto.randomBytes(length);
  for (let i = 0; i < length; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

/**
 * Organization and role of a new session come from user_organizations (not from the users row,
 * which can be stale after a removal): the primary organization when the user is still a member,
 * otherwise their oldest membership.
 */
async function resolveSessionMembership(user: UserRow): Promise<{ organization_id: string; role: string }> {
  const result = await query<{ organization_id: string; role: string; created_at: string }>(
    'SELECT organization_id, role, created_at FROM user_organizations WHERE user_id = $1',
    [user.id]
  );
  const membership = pickSessionMembership(result.rows, user.organization_id);
  if (!membership) {
    throw new AppError(403, 'User is not a member of any organization', 'NOT_A_MEMBER');
  }
  return { organization_id: membership.organization_id, role: membership.role };
}

async function buildAuthTokens(user: UserRow, org: OrgRow, sessionId?: string): Promise<AuthTokens> {
  // Note: user.totp_enabled is included in the returned user object so the frontend
  // can correctly show the 2FA status without an extra API call
  const tokenId = crypto.randomUUID();
  // web-81b: one id per session (login, org switch), kept across refresh rotations
  const sid = sessionId ?? crypto.randomUUID();
  const accessToken = generateAccessToken({
    sid,
    userId: user.id,
    orgId: user.organization_id,
    role: user.role,
    email: user.email,
    isSuperAdmin: user.is_super_admin || false,
  });

  const refreshTokenRaw = generateRefreshToken({
    userId: user.id,
    orgId: user.organization_id,
    tokenId,
    sid,
  });

  const tokenHash = hashToken(refreshTokenRaw);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  await query(
    `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, created_at)
     VALUES ($1, $2, $3, $4, NOW())`,
    [tokenId, user.id, tokenHash, expiresAt.toISOString()]
  );

  return {
    accessToken,
    refreshToken: refreshTokenRaw,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      orgId: user.organization_id,
      orgName: org.name,
      orgIsSuspended: org.is_suspended,
      orgTrialEndsAt: org.trial_ends_at,
      totpEnabled: user.totp_enabled,
      language: user.language ?? 'en',
      isSuperAdmin: user.is_super_admin || false,
      welcomeSurvey: resolveWelcomeStatus(
        {
          onboarding_survey_eligible: org.onboarding_survey_eligible ?? false,
          onboarding_completed_at: org.onboarding_completed_at ?? null,
          onboarding_skipped_at: org.onboarding_skipped_at ?? null,
        },
        user.role,
        user.is_super_admin || false
      ),
      partner: await partnerSessionInfo(user.id, org.id).catch(() => null),
    },
  };
}

interface PromoRow {
  id: string;
  plan: string;
  duration_days: number;
  max_uses: number | null;
  used_count: number;
  is_active: boolean;
  expires_at: string | null;
}

/** The promo code row when it is active, not exhausted and not expired; otherwise null. */
async function findValidPromo(
  client: Awaited<ReturnType<typeof getClient>>,
  code: string
): Promise<PromoRow | null> {
  const promoResult = await client.query<PromoRow>(
    `SELECT id, plan, duration_days, max_uses, used_count, is_active, expires_at
     FROM promo_codes WHERE code = $1`,
    [code.toUpperCase().trim()]
  );
  const promo = promoResult.rows[0];
  if (
    promo && promo.is_active
    && (promo.max_uses === null || promo.used_count < promo.max_uses)
    && (!promo.expires_at || new Date(promo.expires_at) > new Date())
  ) {
    return promo;
  }
  return null;
}

export interface RegisterResult {
  email: string;
  name: string;
  /** True when the promo code was valid at registration; the trial itself is applied on email verification */
  promoApplied: boolean;
}

/**
 * Plans a user can grant themselves at registration. Enterprise is excluded on purpose — it's only
 * ever reachable through the "Contact sales" mailto on pricing, never a /register link, and self-
 * service signup must not be able to hand out an Enterprise trial by crafting the URL.
 */
const SELF_SERVICE_PLANS = new Set(['solo', 'starter', 'pro']);

function resolveRegistrationPlan(requested: string | undefined): string {
  return requested && SELF_SERVICE_PLANS.has(requested) ? requested : 'solo';
}

/** Datos comunes para crear un usuario dueño con su organización (registro con contraseña o con un proveedor). */
export interface CreateAccountInput {
  email: string;
  name: string;
  organizationName: string;
  /** web-79: el nombre de la organización es el de la persona (sin nombre de negocio): slug con sufijo al azar. */
  organizationNameFromPerson?: boolean;
  passwordHash: string;
  /** FALSE si el hash es de una contraseña aleatoria (registro con un proveedor). */
  passwordSet: boolean;
  emailVerified: boolean;
  promoCode?: string;
  plan?: string;
  ref?: string;
  /** web-66b: `?promo=` de la barra de anuncio (código de Stripe). Se guarda solo si es el configurado y está vigente. */
  checkoutPromo?: string;
  language: 'es' | 'en';
  /** Vínculo con el proveedor externo, si la cuenta nace de él. */
  googleSub?: string;
  /**
   * web-65: registro de socio en un solo paso (/partners). La solicitud `applied` se crea en la misma
   * transacción; la prueba empieza en `PARTNER_SIGNUP_TRIAL_PLAN` y sin el cuestionario de bienvenida.
   */
  partnerApplication?: PartnerApplicationInput;
  /** web-71b: zona horaria del navegador. Solo se guarda si es una zona IANA real (signupTimezone). */
  timezone?: string;
  /** web-73: client_id de GA4 (cookie `_ga`, con consentimiento de analítica), ya validado. */
  gaClientId?: string;
}

/**
 * web-71b: la zona horaria que manda el navegador al registrarse, si es una zona IANA real
 * (`America/Bogota`, `UTC`…). Desplazamientos (`+05:00`), texto largo o desconocido → null: la cuenta
 * queda como hoy (`settings.timezone` por defecto).
 */
export function signupTimezone(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 64) return null;
  if (value !== 'UTC' && !/^[A-Za-z][A-Za-z_-]*(\/[A-Za-z0-9][A-Za-z0-9_+-]*){1,2}$/.test(value)) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return null;
  }
}

/**
 * web-65 (decisión de GenSmart, 3 dic.): la organización creada desde el formulario de socio empieza su
 * prueba en Pro, con la duración de siempre (`trial_duration_days`). Solo este flujo: el registro normal
 * sigue con `resolveRegistrationPlan`.
 */
export const PARTNER_SIGNUP_TRIAL_PLAN = 'pro';

export interface CreatedAccount {
  user: UserRow;
  org: OrgRow;
  /** web-65: la solicitud de socio creada con la cuenta. */
  partnerCode?: string;
  /** El código promocional era válido al crear la cuenta. */
  promoValid: boolean;
  /** La prueba de la promoción ya quedó aplicada (solo si la cuenta nace verificada). */
  promoTrialApplied: boolean;
}

/**
 * Crea la organización, el usuario dueño y su membresía en una transacción. La misma lógica para el
 * registro con contraseña y con un proveedor: plan autoservicio, `ref`, Términos, idioma y la prueba.
 * Si la cuenta nace sin verificar, la prueba de la promoción se aplica al verificar el correo
 * (consumeEmailVerificationToken); si nace verificada, se aplica aquí mismo.
 */
export async function createAccount(input: CreateAccountInput): Promise<CreatedAccount> {
  const email = input.email.toLowerCase();
  const existing = await query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
  if (existing.rows.length > 0) {
    throw new AppError(409, 'Email already registered', 'EMAIL_TAKEN');
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Checked before the org INSERT so a default trial can be set in the same statement when no
    // (valid) promo code was given.
    const promoValid = input.promoCode ? (await findValidPromo(client, input.promoCode)) !== null : false;
    // If code is invalid, silently ignore — user still registers with the default trial below
    const trialEndsAt = promoValid
      ? null
      : new Date(Date.now() + (await getTrialDurationDays()) * 24 * 60 * 60 * 1000);
    const plan = input.partnerApplication ? PARTNER_SIGNUP_TRIAL_PLAN : resolveRegistrationPlan(input.plan);

    // web-64: `ref` (enlace o cookie `gs_ref`) de un socio APROBADO y que no sea autorreferido → la
    // organización queda atada a ese socio para siempre. `signup_ref_code` sigue guardando el código tal cual.
    const referredBy = await resolveReferralPartner(client, input.ref, email);

    // web-79: sin nombre de negocio (formulario de la invitación del socio), la organización toma el nombre
    // de la persona con un sufijo al azar en el slug, para que dos "Ana Pérez" no choquen
    const orgSlug = input.organizationNameFromPerson
      ? slugify(`${input.organizationName}-${crypto.randomBytes(3).toString('hex')}`)
      : slugify(input.organizationName);
    const orgResult = await client.query<OrgRow>(
      `INSERT INTO organizations (id, name, slug, plan, subscription_status, trial_ends_at, onboarding_survey_eligible, signup_ref_code,
                                  referred_by_partner_id, referred_at, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 'active', $4, $7, $5, $6, CASE WHEN $6::uuid IS NULL THEN NULL ELSE NOW() END, NOW(), NOW())
       RETURNING id, name, is_suspended, trial_ends_at`,
      // web-65: quien se registra como socio va directo a Socios, sin el cuestionario de bienvenida
      [input.organizationName, orgSlug, plan, trialEndsAt?.toISOString() ?? null, input.ref ?? null, referredBy, !input.partnerApplication]
    );
    const org = orgResult.rows[0];

    // web-71b: la zona del navegador; web-71c: el idioma del usuario que se crea (users.language, ya
    // resuelto). Los dos se suman a settings y conservan el resto.
    const timezone = signupTimezone(input.timezone);
    const orgSettings: Record<string, string> = { language: input.language };
    if (timezone) orgSettings['timezone'] = timezone;
    await client.query(`UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || $2::jsonb WHERE id = $1`, [
      org.id,
      JSON.stringify(orgSettings),
    ]);

    // web-73: client_id de GA4 para el `purchase` del servidor (solo llega con consentimiento de analítica)
    await saveGaClientId(org.id, input.gaClientId, (text, params) => client.query(text, params));

    // web-66b: el código de la barra queda en la organización hasta el fin de la promoción (el checkout lo aplica)
    const checkoutPromo = acceptPromoCode(input.checkoutPromo, env.CHRISTMAS_PROMO_CODE);
    if (checkoutPromo) {
      await client.query(
        'UPDATE organizations SET checkout_promo_code = $2, checkout_promo_expires_at = $3 WHERE id = $1',
        [org.id, checkoutPromo, CHRISTMAS_PROMO.endsAt]
      );
    }

    const userResult = await client.query<UserRow>(
      `INSERT INTO users (id, organization_id, email, name, password_hash, password_set, role, email_verified, google_sub, google_linked_at, terms_accepted_at, terms_version, language, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'owner', $6, $7, CASE WHEN $7::text IS NULL THEN NULL ELSE NOW() END, NOW(), $8, $9, NOW(), NOW())
       RETURNING id, email, name, role, organization_id, password_hash, totp_enabled, totp_secret_encrypted, last_login_at, language, is_super_admin, email_verified`,
      [org.id, email, input.name, input.passwordHash, input.passwordSet, input.emailVerified, input.googleSub ?? null, TERMS_VERSION, input.language]
    );
    const user = userResult.rows[0];
    await forgetRemovedMember(client, email);

    await client.query(
      `INSERT INTO user_organizations (user_id, organization_id, role, created_at)
       VALUES ($1, $2, 'owner', NOW())
       ON CONFLICT (user_id, organization_id) DO NOTHING`,
      [user.id, org.id]
    );

    // web-65: la solicitud de socio, en la misma transacción (si falla, no queda la cuenta a medias)
    const partner = input.partnerApplication
      ? await insertPartnerApplication(client, user.id, input.partnerApplication, { signupFromPartners: true })
      : null;

    // Lo que el registro con contraseña hace al verificar el correo, para la cuenta que ya nace verificada
    const promoTrialApplied =
      input.emailVerified && promoValid && input.promoCode
        ? await applyVerifiedPromoTrial(client, org.id, input.promoCode)
        : false;

    await client.query('COMMIT');

    // Create Stripe customer async (don't block registration)
    import('../services/stripe.service').then(({ createCustomer }) =>
      createCustomer(org.id, email, input.name).catch(err =>
        console.error('[Stripe] Failed to create customer on register:', err)
      )
    ).catch(() => {/* ignore import error */});

    return { user, org, promoValid, promoTrialApplied, ...(partner ? { partnerCode: partner.code } : {}) };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    // Handle unique constraint violation on org slug (or a concurrent signup with the same email/sub)
    if (err && typeof err === 'object' && 'code' in err && (err as Record<string, unknown>).code === '23505') {
      const constraint = String((err as Record<string, unknown>).constraint ?? '');
      if (constraint.includes('email') || constraint.includes('google_sub')) {
        throw new AppError(409, 'Email already registered', 'EMAIL_TAKEN');
      }
      throw new AppError(409, 'Organization name already taken. Please choose a different name.', 'ORG_SLUG_TAKEN');
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function register(input: {
  email: string;
  password: string;
  name: string;
  /** web-79: opcional; sin él (invitación del socio) la organización toma el nombre de la persona. */
  organizationName?: string;
  promoCode?: string;
  plan?: string;
  acceptTerms: true;
  /** `?ref=` del enlace (ya validado por registerSchema): solo atribución. */
  ref?: string;
  /** web-66b: `?promo=` de la barra de anuncio. */
  checkoutPromo?: string;
  /** Idioma de la pantalla de registro (o de Accept-Language), en users.language. */
  language: 'es' | 'en';
  /** web-71b: zona horaria del navegador. */
  timezone?: string;
  /** web-73: client_id de GA4. */
  gaClientId?: string;
}): Promise<RegisterResult> {
  const { user, promoValid } = await createAccount({
    email: input.email,
    name: input.name,
    organizationName: input.organizationName?.trim() || input.name.trim(),
    organizationNameFromPerson: !input.organizationName?.trim(),
    passwordHash: await bcrypt.hash(input.password, 12),
    passwordSet: true,
    emailVerified: false,
    promoCode: input.promoCode,
    plan: input.plan,
    ref: input.ref,
    checkoutPromo: input.checkoutPromo,
    language: input.language,
    timezone: input.timezone,
    gaClientId: input.gaClientId,
  });

  // Ask the address owner to confirm before sending anything else (the welcome email goes out on
  // confirmation). Async, don't block registration.
  generateEmailVerificationToken(user.id, promoValid ? input.promoCode : undefined)
    .then(token => sendVerificationEmail({ name: user.name, email: user.email, language: user.language }, token))
    .catch(err => console.error('[Email] Failed to send verification email:', err));

  return { email: user.email, name: user.name, promoApplied: promoValid };
}

/**
 * Lo que sigue a una credencial válida (contraseña o proveedor): correo verificado, 2FA y sesión en la
 * organización que toca. Exportada para el ingreso con proveedores (social-auth.service).
 */
export async function completeSignIn(user: UserRow): Promise<AuthTokens | TwoFactorRequired> {
  if (!user.email_verified) {
    throw new AppError(403, 'Please verify your email before logging in', 'EMAIL_NOT_VERIFIED');
  }

  if (user.totp_enabled) {
    const tempToken = generateTempToken({ userId: user.id, purpose: '2fa' });
    return { requires2FA: true, tempToken };
  }

  const membership = await resolveSessionMembership(user);
  const sessionUser: UserRow = { ...user, organization_id: membership.organization_id, role: membership.role };
  const orgResult = await query<OrgRow>(
    SESSION_ORG_SQL,
    [sessionUser.organization_id]
  );
  const org = orgResult.rows[0];

  await query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);

  return buildAuthTokens(sessionUser, org);
}

export async function login(input: {
  email: string;
  password: string;
  ip?: string;
}): Promise<AuthTokens | TwoFactorRequired> {
  // Failed-login counters: per (email + IP) and per email. They are checked BEFORE the bcrypt
  // comparison; if Redis is down the login is allowed (a warning is logged, never the email).
  const emailLower = input.email.toLowerCase();
  const pairKey = buildAttemptKey(['login', emailLower, input.ip ?? 'unknown']);
  const emailKey = buildAttemptKey(['login-email', emailLower]);
  try {
    const [pairCount, emailCount] = await Promise.all([failureCount(pairKey), failureCount(emailKey)]);
    if (
      isBlocked(pairCount, ATTEMPT_LIMITS.loginPerEmailAndIp.max) ||
      isBlocked(emailCount, ATTEMPT_LIMITS.loginPerEmail.max)
    ) {
      throw new AppError(429, 'Too many attempts, please try again later', 'TOO_MANY_ATTEMPTS');
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    console.warn('[auth] Login attempt limiter unavailable (Redis error): login allowed');
  }
  const recordLoginFailure = async (): Promise<void> => {
    try {
      await Promise.all([
        recordFailure(pairKey, ATTEMPT_LIMITS.loginPerEmailAndIp.windowSeconds),
        recordFailure(emailKey, ATTEMPT_LIMITS.loginPerEmail.windowSeconds),
      ]);
    } catch {
      console.warn('[auth] Could not record a failed login (Redis error)');
    }
  };

  const result = await query<UserRow>(
    `SELECT u.id, u.email, u.name, u.role, u.organization_id, u.password_hash,
            u.totp_enabled, u.totp_secret_encrypted, u.last_login_at, u.language,
            u.is_super_admin,
            u.email_verified
     FROM users u
     WHERE u.email = $1`,
    [input.email.toLowerCase()]
  );

  const user = result.rows[0];
  if (!user) {
    // web-77: alguien quitado de su última organización (fila borrada) con su contraseña correcta
    // recibe "ya no tienes acceso". Sin fila guardada o con contraseña incorrecta, la respuesta
    // genérica de siempre: no se revela si el correo existe.
    const removed = await isRemovedMemberLogin(emailLower, input.password, DUMMY_PASSWORD_HASH).catch(() => null);
    if (removed === null) await bcrypt.compare(input.password, DUMMY_PASSWORD_HASH); // only equalizes timing
    if (removed) {
      await clearFailures(pairKey).catch(() => undefined);
      throw new AppError(403, 'You no longer have access to any organization', 'NO_ORGANIZATION_ACCESS');
    }
    await recordLoginFailure();
    throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const passwordMatch = await bcrypt.compare(input.password, user.password_hash);
  if (!passwordMatch) {
    await recordLoginFailure();
    throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
  }
  await clearFailures(pairKey).catch(() => undefined);

  try {
    return await completeSignIn(user);
  } catch (err) {
    // Usuario que sigue existiendo pero sin ninguna membresía: mismo aviso que el de arriba
    if (err instanceof AppError && err.code === 'NOT_A_MEMBER') {
      throw new AppError(403, 'You no longer have access to any organization', 'NO_ORGANIZATION_ACCESS');
    }
    throw err;
  }
}

export async function verify2FA(input: {
  tempToken: string;
  code: string;
}): Promise<AuthTokens> {
  let payload: { userId: string; orgId?: string };
  try {
    payload = verifyTempToken(input.tempToken);
  } catch {
    throw new AppError(401, 'Invalid or expired token', 'INVALID_TOKEN');
  }

  // Wrong-code limiter per user. It FAILS CLOSED: without Redis there is no way to bound the guesses.
  const twoFaKey = buildAttemptKey(['2fa', payload.userId]);
  try {
    if (isBlocked(await failureCount(twoFaKey), ATTEMPT_LIMITS.twoFactorPerUser.max)) {
      throw new AppError(429, 'Too many attempts, please try again later', 'TOO_MANY_ATTEMPTS');
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    console.warn('[auth] 2FA attempt limiter unavailable (Redis error): verification refused');
    throw new AppError(503, 'Service temporarily unavailable', 'RATE_LIMIT_UNAVAILABLE');
  }

  const result = await query<UserRow>(
    `SELECT u.id, u.email, u.name, u.role, u.organization_id, u.password_hash,
            u.totp_enabled, u.totp_secret_encrypted, u.last_login_at, u.language,
            u.is_super_admin
     FROM users u WHERE u.id = $1`,
    [payload.userId]
  );
  const user = result.rows[0];
  if (!user || !user.totp_enabled || !user.totp_secret_encrypted) {
    throw new AppError(401, 'Invalid token', 'INVALID_TOKEN');
  }

  const secret = decrypt(user.totp_secret_encrypted);
  const isValid = speakeasy.totp.verify({ secret, token: input.code, encoding: 'base32', window: 1 });

  if (!isValid) {
    // Try backup codes
    const backupCodes = await query<BackupCodeRow>(
      'SELECT id, code_hash, used FROM backup_codes WHERE user_id = $1 AND used = false',
      [user.id]
    );
    const codeHash = hashToken(input.code.toUpperCase());
    const matchingCode = backupCodes.rows.find(bc => bc.code_hash === codeHash);

    if (!matchingCode) {
      await recordFailure(twoFaKey, ATTEMPT_LIMITS.twoFactorPerUser.windowSeconds).catch(() => undefined);
      throw new AppError(401, 'Invalid 2FA code', 'INVALID_2FA_CODE');
    }

    await query('UPDATE backup_codes SET used = true, used_at = NOW() WHERE id = $1', [matchingCode.id]);
  }
  await clearFailures(twoFaKey).catch(() => undefined);

  // A temporary token issued by an organization access link targets that organization
  let membership: { organization_id: string; role: string };
  if (payload.orgId) {
    const targetMembership = await query<{ role: string }>(
      'SELECT role FROM user_organizations WHERE user_id = $1 AND organization_id = $2',
      [user.id, payload.orgId]
    );
    if (!targetMembership.rows[0]) {
      throw new AppError(403, 'User is not a member of this organization', 'NOT_A_MEMBER');
    }
    membership = { organization_id: payload.orgId, role: targetMembership.rows[0].role };
  } else {
    membership = await resolveSessionMembership(user);
  }
  const sessionUser: UserRow = { ...user, organization_id: membership.organization_id, role: membership.role };
  const orgResult = await query<OrgRow>(
    SESSION_ORG_SQL,
    [sessionUser.organization_id]
  );
  const org = orgResult.rows[0];
  await query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);

  return buildAuthTokens(sessionUser, org);
}

const REFRESH_GRACE_SECONDS = 10;
const refreshRotatedKey = (tokenId: string) => `refresh:rotated:${tokenId}`;

/**
 * A refresh token that is already marked as used. If it was rotated a moment ago (two tabs refreshing
 * at once) the request is simply refused; otherwise it is treated as a stolen token and every token
 * of the user is invalidated. If Redis is unavailable the strict behaviour applies.
 */
async function rejectUsedRefreshToken(tokenId: string, userId: string): Promise<never> {
  const justRotated = async (): Promise<boolean> => {
    try {
      return (await redis.exists(refreshRotatedKey(tokenId))) === 1;
    } catch {
      return false;
    }
  };
  // The winner of the race sets the marker right after its UPDATE: allow it a moment to appear
  if ((await justRotated()) || (await new Promise((r) => setTimeout(r, 75)).then(justRotated))) {
    throw new AppError(401, 'Refresh token already rotated', 'TOKEN_ROTATED');
  }
  // Invalidate all tokens for this user (possible token theft), access tokens included (web-81b)
  await query('UPDATE refresh_tokens SET used = true WHERE user_id = $1', [userId]);
  await revokeAllUserSessions(userId);
  throw new AppError(401, 'Refresh token reuse detected. Please log in again.', 'TOKEN_REUSE');
}

/**
 * Read-only counterpart to refreshToken(): verifies the refresh token's signature and that its
 * stored record is unused/unexpired, but never rotates or marks it used. Used by server-side
 * route gating (e.g. the /admin layout) where the caller cannot propagate a rotated Set-Cookie
 * back to the browser.
 */
export async function verifySession(currentRefreshToken: string): Promise<{ isSuperAdmin: boolean }> {
  const tokenHash = hashToken(currentRefreshToken);

  const tokenResult = await query<RefreshTokenRow>(
    `SELECT id, user_id, token_hash, expires_at, used
     FROM refresh_tokens
     WHERE token_hash = $1`,
    [tokenHash]
  );
  const storedToken = tokenResult.rows[0];
  if (!storedToken || storedToken.used || new Date(storedToken.expires_at) < new Date()) {
    throw new AppError(401, 'Invalid refresh token', 'INVALID_REFRESH_TOKEN');
  }

  let payload: { userId: string };
  try {
    payload = verifyRefreshToken(currentRefreshToken);
  } catch {
    throw new AppError(401, 'Invalid refresh token', 'INVALID_REFRESH_TOKEN');
  }
  if (payload.userId !== storedToken.user_id) {
    throw new AppError(401, 'Invalid refresh token', 'INVALID_REFRESH_TOKEN');
  }

  const userResult = await query<{ is_super_admin: boolean }>(
    'SELECT is_super_admin FROM users WHERE id = $1',
    [storedToken.user_id]
  );
  const user = userResult.rows[0];
  if (!user) {
    throw new AppError(401, 'User not found', 'USER_NOT_FOUND');
  }

  return { isSuperAdmin: user.is_super_admin || false };
}

/**
 * web-58: the user's role in the organization itself and, when it is a sub-account, in its parent
 * (the same two values orgContext reads). Feed them to resolveEffectiveRole.
 */
async function sessionRoles(userId: string, orgId: string): Promise<[string | null, string | null]> {
  const r = await query<{ member_role: string | null; parent_role: string | null }>(
    `SELECT (SELECT uo.role FROM user_organizations uo
              WHERE uo.user_id = $1 AND uo.organization_id = $2) AS member_role,
            (SELECT po.role FROM sub_accounts sa
               JOIN user_organizations po
                 ON po.organization_id = sa.parent_organization_id AND po.user_id = $1
              WHERE sa.child_organization_id = $2
              ORDER BY CASE po.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END
              LIMIT 1) AS parent_role`,
    [userId, orgId]
  );
  return [r.rows[0]?.member_role ?? null, r.rows[0]?.parent_role ?? null];
}

/**
 * web-58: a full session (access + refresh, same as login) in `orgId` for a user who is already signed in.
 * Used to enter a sub-account and to go back to its parent. The caller checks the user may go there;
 * here the effective role is read again and a user without one gets 403 NOT_A_MEMBER.
 */
export async function issueSessionForOrg(userId: string, orgId: string): Promise<AuthTokens> {
  const userResult = await query<UserRow>(
    `SELECT u.id, u.email, u.name, u.role, u.organization_id, u.password_hash,
            u.totp_enabled, u.totp_secret_encrypted, u.last_login_at, u.language,
            u.is_super_admin
     FROM users u WHERE u.id = $1`,
    [userId]
  );
  const user = userResult.rows[0];
  if (!user) throw new AppError(401, 'User not found', 'USER_NOT_FOUND');
  const role = resolveEffectiveRole(...(await sessionRoles(userId, orgId)));
  if (!role) throw new AppError(403, 'Not a member of this organization', 'NOT_A_MEMBER');
  const org = (await query<OrgRow>(SESSION_ORG_SQL, [orgId])).rows[0];
  if (!org) throw new AppError(404, 'Organization not found', 'ORG_NOT_FOUND');
  return buildAuthTokens({ ...user, organization_id: orgId, role }, org);
}

export async function refreshToken(currentRefreshToken: string): Promise<AuthTokens> {
  const tokenHash = hashToken(currentRefreshToken);

  const tokenResult = await query<RefreshTokenRow>(
    `SELECT id, user_id, token_hash, expires_at, used
     FROM refresh_tokens
     WHERE token_hash = $1`,
    [tokenHash]
  );

  const storedToken = tokenResult.rows[0];

  if (!storedToken) {
    throw new AppError(401, 'Invalid refresh token', 'INVALID_REFRESH_TOKEN');
  }

  // Reuse detection (with a short grace period for concurrent renewals): token was already used
  if (storedToken.used) {
    await rejectUsedRefreshToken(storedToken.id, storedToken.user_id);
  }

  if (new Date(storedToken.expires_at) < new Date()) {
    throw new AppError(401, 'Refresh token expired', 'TOKEN_EXPIRED');
  }

  // The org this session belongs to lives in the refresh token's own JWT
  // claim, NOT users.organization_id — a user can belong to multiple orgs
  // (user_organizations, migration 048), and re-deriving the org from their
  // primary column here would silently switch a multi-org user back to
  // their primary org on every refresh, regardless of which org they
  // actually logged into (this was the CAØS Studio / Dysruptia bug).
  let payload: { userId: string; orgId: string; tokenId: string; sid?: string };
  try {
    payload = verifyRefreshToken(currentRefreshToken);
  } catch {
    throw new AppError(401, 'Invalid refresh token', 'INVALID_REFRESH_TOKEN');
  }
  if (payload.userId !== storedToken.user_id) {
    throw new AppError(401, 'Invalid refresh token', 'INVALID_REFRESH_TOKEN');
  }

  // Atomic gate: only one request can flip used from false to true
  const gate = await query<{ id: string }>(
    'UPDATE refresh_tokens SET used = true WHERE id = $1 AND used = false RETURNING id',
    [storedToken.id]
  );
  if (gate.rows.length === 0) {
    await rejectUsedRefreshToken(storedToken.id, storedToken.user_id);
  }
  // Marker for the concurrent request that lost the race (set right away, before any other work)
  await redis.set(refreshRotatedKey(storedToken.id), '1', 'EX', REFRESH_GRACE_SECONDS).catch(() => undefined);

  const userResult = await query<UserRow>(
    `SELECT u.id, u.email, u.name, u.role, u.organization_id, u.password_hash,
            u.totp_enabled, u.totp_secret_encrypted, u.last_login_at, u.language,
            u.is_super_admin
     FROM users u WHERE u.id = $1`,
    [storedToken.user_id]
  );
  const user = userResult.rows[0];
  if (!user) {
    throw new AppError(401, 'User not found', 'USER_NOT_FOUND');
  }

  // web-58: a sub-account session has no membership row of its own; its role comes from the parent
  // (same rule as orgContext: resolveEffectiveRole, only owner/admin of the parent).
  const role = resolveEffectiveRole(...(await sessionRoles(payload.userId, payload.orgId)));
  if (!role) {
    throw new AppError(403, 'User is no longer a member of this organization', 'NOT_A_MEMBER');
  }

  const orgResult = await query<OrgRow>(
    SESSION_ORG_SQL,
    [payload.orgId]
  );
  const org = orgResult.rows[0];
  if (!org) {
    throw new AppError(404, 'Organization not found', 'ORG_NOT_FOUND');
  }

  const targetUser: UserRow = { ...user, organization_id: payload.orgId, role };
  // web-81b: the session keeps its id (tokens from before web-81b adopt their token id)
  return buildAuthTokens(targetUser, org, payload.sid ?? payload.tokenId);
}

/** Session id of a refresh token (signature checked; expiry ignored: logging out is always allowed). */
export function sessionIdOfRefreshToken(token: string): string | null {
  try {
    const p = jwt.verify(token, env.JWT_REFRESH_SECRET, { ignoreExpiration: true }) as { sid?: unknown; tokenId?: unknown };
    const sid = typeof p.sid === 'string' ? p.sid : typeof p.tokenId === 'string' ? p.tokenId : null;
    return sid;
  } catch {
    return null;
  }
}

export async function logout(currentRefreshToken: string): Promise<void> {
  const tokenHash = hashToken(currentRefreshToken);
  await query('UPDATE refresh_tokens SET used = true WHERE token_hash = $1', [tokenHash]);
  // web-81b: the access tokens of this session stop working now, not when they expire
  await revokeSession(sessionIdOfRefreshToken(currentRefreshToken));
}

export async function generateEmailVerificationToken(userId: string, promoCode?: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

  await query(
    `INSERT INTO email_verifications (id, user_id, token_hash, expires_at, promo_code, created_at)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, NOW())`,
    [userId, tokenHash, expiresAt.toISOString(), promoCode ?? null]
  );

  return token;
}

type DbClient = Awaited<ReturnType<typeof getClient>>;

/**
 * Prueba de la promoción para una cuenta ya verificada, re-validada en este momento (puede haber
 * vencido o agotado). Devuelve si quedó aplicada.
 */
async function applyVerifiedPromoTrial(client: DbClient, organizationId: string, promoCode: string): Promise<boolean> {
  const promo = await findValidPromo(client, promoCode);
  if (!promo) return false;
  // Guarded increment: never goes past max_uses even with concurrent verifications
  const bumped = await client.query(
    `UPDATE promo_codes SET used_count = used_count + 1
     WHERE id = $1 AND (max_uses IS NULL OR used_count < max_uses)`,
    [promo.id]
  );
  if ((bumped.rowCount ?? 0) === 0) return false;
  const trialEndsAt = new Date();
  trialEndsAt.setDate(trialEndsAt.getDate() + promo.duration_days);
  await client.query(
    `UPDATE organizations
     SET plan = $1, trial_ends_at = $2, promo_code_id = $3, updated_at = NOW()
     WHERE id = $4`,
    [promo.plan, trialEndsAt.toISOString(), promo.id, organizationId]
  );
  // web-60: si tuviera subcuentas, reflejan el plan (una cuenta recién verificada no las tiene)
  await syncSubAccountsFromParent(organizationId, client);
  return true;
}

/**
 * Lo que pasa con la organización al verificar el correo: la promoción elegida al registrarse (si
 * sigue válida) o, si no, la prueba por defecto. Exportada para el vínculo con un proveedor, que
 * también verifica el correo.
 */
export async function applyPromoOnVerification(
  client: DbClient,
  organizationId: string,
  promoCode: string | null
): Promise<void> {
  const promoTrialApplied = promoCode ? await applyVerifiedPromoTrial(client, organizationId, promoCode) : false;

  // Safety net for the race window between registration and verification: a promo code that was
  // valid at registration (so register() skipped the default trial) can expire or be exhausted by
  // the time the email is confirmed. If so, trial_ends_at is still NULL here — fall back to the
  // same default trial register() would have set had no promo code been given at all.
  if (!promoTrialApplied) {
    const trialEndsAt = new Date(Date.now() + (await getTrialDurationDays()) * 24 * 60 * 60 * 1000);
    await client.query(
      `UPDATE organizations SET trial_ends_at = $1, updated_at = NOW()
       WHERE id = $2 AND trial_ends_at IS NULL`,
      [trialEndsAt.toISOString(), organizationId]
    );
  }
}

export async function consumeEmailVerificationToken(token: string): Promise<void> {
  const tokenHash = hashToken(token);

  const client = await getClient();
  let user: { email: string; name: string; organization_id: string; language: string | null } | undefined;
  try {
    await client.query('BEGIN');

    const claimed = await client.query<{ user_id: string; promo_code: string | null }>(
      `UPDATE email_verifications SET used = true
       WHERE token_hash = $1 AND used = false AND expires_at > NOW()
       RETURNING user_id, promo_code`,
      [tokenHash]
    );
    const row = claimed.rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      throw new AppError(400, 'Invalid or expired verification token', 'INVALID_VERIFICATION_TOKEN');
    }

    const updated = await client.query<{ email: string; name: string; organization_id: string; language: string | null }>(
      'UPDATE users SET email_verified = true, updated_at = NOW() WHERE id = $1 RETURNING email, name, organization_id, language',
      [row.user_id]
    );
    user = updated.rows[0];

    if (user) {
      await applyPromoOnVerification(client, user.organization_id, row.promo_code);
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  if (user) {
    const welcomed = user;
    query<{ name: string }>('SELECT name FROM organizations WHERE id = $1', [welcomed.organization_id])
      .then((org) =>
        sendWelcomeEmail({
          name: welcomed.name,
          email: welcomed.email,
          language: welcomed.language,
          organizationName: org.rows[0]?.name,
        })
      )
      .catch(err => console.error('[Email] Failed to send welcome email:', err));
  }
}

export async function resendVerificationEmail(email: string): Promise<void> {
  // Same per-email hourly cap as forgot-password, under its own key. Over the limit nothing is created
  // or sent; the caller still answers the same generic message. Redis down: carry on.
  try {
    const count = await recordFailure(
      buildAttemptKey(['resend-verify', email.toLowerCase()]),
      ATTEMPT_LIMITS.forgotPasswordPerEmail.windowSeconds
    );
    if (count > ATTEMPT_LIMITS.forgotPasswordPerEmail.max) return;
  } catch {
    console.warn('[auth] Resend-verification limiter unavailable (Redis error): request allowed');
  }

  const result = await query<{ id: string; email: string; name: string; email_verified: boolean; language: string | null }>(
    'SELECT id, email, name, email_verified, language FROM users WHERE email = $1',
    [email.toLowerCase()]
  );
  const user = result.rows[0];

  // Never reveal whether the email exists or is already verified
  if (!user || user.email_verified) return;

  // Carry over the promo code chosen at registration, so asking for a new link does not lose it
  const previous = await query<{ promo_code: string }>(
    `SELECT promo_code FROM email_verifications
     WHERE user_id = $1 AND promo_code IS NOT NULL
     ORDER BY created_at DESC LIMIT 1`,
    [user.id]
  );
  const token = await generateEmailVerificationToken(user.id, previous.rows[0]?.promo_code);
  sendVerificationEmail({ name: user.name, email: user.email, language: user.language }, token).catch(err =>
    console.error('[Email] Failed to resend verification email:', err)
  );
}

export async function forgotPassword(email: string): Promise<void> {
  // At most 3 requests per email per hour. Over the limit nothing is created or sent, and the caller
  // still answers the same generic message (the limit is never revealed). Redis down: carry on.
  try {
    const count = await recordFailure(
      buildAttemptKey(['forgot', email.toLowerCase()]),
      ATTEMPT_LIMITS.forgotPasswordPerEmail.windowSeconds
    );
    if (count > ATTEMPT_LIMITS.forgotPasswordPerEmail.max) return;
  } catch {
    console.warn('[auth] Forgot-password limiter unavailable (Redis error): request allowed');
  }

  const result = await query<Pick<UserRow, 'id' | 'email' | 'name' | 'language'>>(
    'SELECT id, email, name, language FROM users WHERE email = $1',
    [email.toLowerCase()]
  );
  const user = result.rows[0];

  // Always respond OK — don't reveal if email exists
  if (!user) return;

  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

  await query(
    `INSERT INTO password_resets (id, user_id, token_hash, expires_at, created_at)
     VALUES (gen_random_uuid(), $1, $2, $3, NOW())`,
    [user.id, tokenHash, expiresAt.toISOString()]
  );

  sendPasswordResetEmail({ name: user.name, email: user.email, language: user.language }, token).catch(err =>
    console.error('[Email] Failed to send password reset email:', err)
  );
}

export async function resetPassword(input: {
  token: string;
  password: string;
  /** Idioma de la pantalla. Solo se guarda si la cuenta nunca ingresó (aceptar una invitación). */
  language?: 'es' | 'en';
}): Promise<void> {
  const tokenHash = hashToken(input.token);

  // Hash first (slow), then claim the token and change the password in one transaction
  const passwordHash = await bcrypt.hash(input.password, 12);

  const client = await getClient();
  try {
    await client.query('BEGIN');

    const claimed = await client.query<{ user_id: string }>(
      `UPDATE password_resets SET used = true
       WHERE token_hash = $1 AND used = false AND expires_at > NOW()
       RETURNING user_id`,
      [tokenHash]
    );
    const row = claimed.rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      throw new AppError(400, 'Invalid or expired reset token', 'INVALID_RESET_TOKEN');
    }

    // Using an emailed reset link proves the user reads this mailbox, so the email counts as verified too
    await client.query(
      'UPDATE users SET password_hash = $1, email_verified = true, updated_at = NOW() WHERE id = $2',
      [passwordHash, row.user_id]
    );
    // Aceptar una invitación (cuenta que nunca ingresó): el idioma de la pantalla pasa a ser el suyo
    if (input.language) {
      await client.query(
        'UPDATE users SET language = $1 WHERE id = $2 AND last_login_at IS NULL',
        [input.language, row.user_id]
      );
    }
    // Invalidate all refresh tokens
    await client.query('UPDATE refresh_tokens SET used = true WHERE user_id = $1', [row.user_id]);

    await client.query('COMMIT');
    // web-81b: and every open access token (new password = every other session ends now)
    await revokeAllUserSessions(row.user_id);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function setup2FA(_userId: string): Promise<{ secret: string; qrCode: string }> {
  const generated = speakeasy.generateSecret({ name: 'GenSmart', issuer: 'GenSmart' });
  const qrCode = await qrcode.toDataURL(generated.otpauth_url ?? '');
  return { secret: generated.base32, qrCode };
}

export async function enable2FA(
  userId: string,
  secret: string,
  code: string
): Promise<{ backupCodes: string[] }> {
  // A second factor that is already active cannot be replaced from here (disable it first)
  const current = await query<{ totp_enabled: boolean }>('SELECT totp_enabled FROM users WHERE id = $1', [userId]);
  if (current.rows[0]?.totp_enabled) {
    throw new AppError(409, '2FA is already enabled', 'TOTP_ALREADY_ENABLED');
  }

  const isValid = speakeasy.totp.verify({ secret, token: code, encoding: 'base32', window: 1 });
  if (!isValid) {
    throw new AppError(400, 'Invalid 2FA code', 'INVALID_2FA_CODE');
  }

  const encryptedSecret = encrypt(secret);
  await query(
    `UPDATE users SET totp_secret_encrypted = $1, totp_enabled = true, updated_at = NOW() WHERE id = $2`,
    [encryptedSecret, userId]
  );

  // Delete old backup codes
  await query('DELETE FROM backup_codes WHERE user_id = $1', [userId]);

  // Generate 10 backup codes
  const rawCodes: string[] = [];
  const insertValues: string[] = [];
  const insertParams: unknown[] = [];

  for (let i = 0; i < 10; i++) {
    const rawCode = generateRandomCode(8);
    rawCodes.push(rawCode);
    const codeHash = hashToken(rawCode);
    const paramBase = i * 3;
    insertValues.push(`(gen_random_uuid(), $${paramBase + 1}, $${paramBase + 2}, $${paramBase + 3}, NOW())`);
    insertParams.push(userId, codeHash, false);
  }

  await query(
    `INSERT INTO backup_codes (id, user_id, code_hash, used, created_at) VALUES ${insertValues.join(', ')}`,
    insertParams
  );

  return { backupCodes: rawCodes };
}

/**
 * Create a brand-new Organization and either a new User (owner) or a bridge
 * membership to an existing User (identified by email), without issuing any
 * session/JWT. Callable from a non-HTTP context (e.g. an internal
 * provisioning webhook) — no req/res dependency.
 *
 * Does NOT touch the existing user's `users.organization_id`/`role` when
 * linking to an already-registered email: that column keeps acting as their
 * primary org for normal password login, exactly as before. The new
 * membership is recorded only in `user_organizations`, and access to this
 * specific org is granted via the org-access token flow below (which reads
 * the org id from the token, not from `users.organization_id`).
 */
export async function provisionOrganization(input: {
  email: string;
  name: string;
  organizationName: string;
  plan: string;
  billingSource: string;
  externalSubscriptionId: string;
  /** Sin pantalla: Accept-Language de la llamada. Se corrige al aceptar en /org-access. */
  language: 'es' | 'en';
  /**
   * web-71c: el idioma de la tienda solo si se conoce (no el de respaldo). Con un usuario que ya existe
   * manda el suyo. Sin ninguno, settings.language queda como hoy.
   */
  knownLanguage?: 'es' | 'en';
}): Promise<{ userId: string; organizationId: string; isNewUser: boolean }> {
  const email = input.email.toLowerCase();
  const client = await getClient();

  try {
    await client.query('BEGIN');

    const orgSlug = slugify(`${input.organizationName}-${crypto.randomBytes(3).toString('hex')}`);
    const orgResult = await client.query<{ id: string }>(
      `INSERT INTO organizations
         (id, name, slug, plan, subscription_status, billing_source, external_subscription_id, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 'active', $4, $5, NOW(), NOW())
       RETURNING id`,
      [input.organizationName, orgSlug, input.plan, input.billingSource, input.externalSubscriptionId]
    );
    const organizationId = orgResult.rows[0]!.id;

    const existingUser = await client.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [email]
    );

    let userId: string;
    const isNewUser = existingUser.rows.length === 0;

    if (isNewUser) {
      const tempPasswordHash = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10);
      const userResult = await client.query<{ id: string }>(
        `INSERT INTO users (id, organization_id, email, name, password_hash, role, email_verified, language, created_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, 'owner', false, $5, NOW(), NOW())
         RETURNING id`,
        [organizationId, email, input.name, tempPasswordHash, input.language]
      );
      userId = userResult.rows[0]!.id;
    } else {
      userId = existingUser.rows[0]!.id;
    }

    // web-71c: el idioma de la organización, solo si se conoce: el del usuario que ya existía, o el de la tienda
    const ownerLanguage = isNewUser
      ? input.knownLanguage
      : ((await client.query<{ language: string | null }>('SELECT language FROM users WHERE id = $1', [userId])).rows[0]?.language ?? undefined);
    if (ownerLanguage === 'es' || ownerLanguage === 'en') {
      await client.query(`UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || jsonb_build_object('language', $2::text) WHERE id = $1`, [
        organizationId,
        ownerLanguage,
      ]);
    }

    // Owner of this specific org either way — it's their store, regardless of
    // whether they already own a different GenSmart organization elsewhere.
    await client.query(
      `INSERT INTO user_organizations (user_id, organization_id, role, created_at)
       VALUES ($1, $2, 'owner', NOW())
       ON CONFLICT (user_id, organization_id) DO NOTHING`,
      [userId, organizationId]
    );

    await client.query('COMMIT');
    return { userId, organizationId, isNewUser };
  } catch (err) {
    await client.query('ROLLBACK');
    if (err && typeof err === 'object' && 'code' in err && (err as Record<string, unknown>).code === '23505') {
      throw new AppError(409, 'Organization slug collision, please retry', 'ORG_SLUG_TAKEN');
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Generate a one-time passwordless access token scoped to one specific
 * (user, organization) pair and email it. Unlike `forgotPassword`, the
 * consuming endpoint never asks for a password — it logs the user straight
 * into that organization.
 */
export async function generateOrgAccessToken(
  userId: string,
  organizationId: string
): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

  await query(
    `INSERT INTO org_access_tokens (id, user_id, organization_id, token_hash, expires_at, created_at)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, NOW())`,
    [userId, organizationId, tokenHash, expiresAt.toISOString()]
  );

  return token;
}

export async function sendOrgAccessLinkEmail(
  userId: string,
  organizationId: string,
  storeName: string
): Promise<void> {
  const userResult = await query<{ email: string; name: string; language: string | null }>(
    'SELECT email, name, language FROM users WHERE id = $1',
    [userId]
  );
  const user = userResult.rows[0];
  if (!user) throw new AppError(404, 'User not found', 'USER_NOT_FOUND');

  const token = await generateOrgAccessToken(userId, organizationId);

  // Fire-and-forget, matching sendWelcomeEmail/forgotPassword: a transient
  // SMTP failure must not roll back provisioning (org/agent/MCP already
  // exist by the time this runs) or block the caller's response.
  sendOrgAccessEmail({ name: user.name, email: user.email, language: user.language }, storeName, token).catch((err) =>
    console.error('[Email] Failed to send org access email:', err)
  );
}

/**
 * Consume a passwordless org-access token and return full session tokens
 * scoped to the organization the link was generated for — which may differ
 * from the user's `users.organization_id` (their other, primary org). Reads
 * the effective role from `user_organizations` for that specific org.
 */
export async function consumeOrgAccessToken(
  token: string,
  language?: 'es' | 'en'
): Promise<AuthTokens | TwoFactorRequired> {
  const tokenHash = hashToken(token);

  // Atomic gate: the first request to flip used from false to true gets the token
  const claimed = await query<{ id: string; user_id: string; organization_id: string }>(
    `UPDATE org_access_tokens SET used = true
     WHERE token_hash = $1 AND used = false AND expires_at > NOW()
     RETURNING id, user_id, organization_id`,
    [tokenHash]
  );
  const tokenRow = claimed.rows[0];
  if (!tokenRow) {
    throw new AppError(400, 'Invalid or expired access token', 'INVALID_ACCESS_TOKEN');
  }

  const membershipResult = await query<{ role: string }>(
    'SELECT role FROM user_organizations WHERE user_id = $1 AND organization_id = $2',
    [tokenRow.user_id, tokenRow.organization_id]
  );
  const membership = membershipResult.rows[0];
  if (!membership) {
    throw new AppError(403, 'User is not a member of this organization', 'NOT_A_MEMBER');
  }

  // Primer ingreso por el enlace (Tiendanube): el idioma de la pantalla pasa a ser el suyo
  if (language) {
    await query('UPDATE users SET language = $1 WHERE id = $2 AND last_login_at IS NULL', [language, tokenRow.user_id]);
  }

  const userResult = await query<UserRow>(
    `SELECT u.id, u.email, u.name, u.role, u.organization_id, u.password_hash,
            u.totp_enabled, u.totp_secret_encrypted, u.last_login_at, u.language,
            u.is_super_admin
     FROM users u WHERE u.id = $1`,
    [tokenRow.user_id]
  );
  const user = userResult.rows[0];
  if (!user) throw new AppError(404, 'User not found', 'USER_NOT_FOUND');

  const orgResult = await query<OrgRow>(
    SESSION_ORG_SQL,
    [tokenRow.organization_id]
  );
  const org = orgResult.rows[0];
  if (!org) throw new AppError(404, 'Organization not found', 'ORG_NOT_FOUND');

  // The link must not skip the second factor: the session is issued after /2fa/verify
  if (user.totp_enabled) {
    const tempToken = generateTempToken({ userId: user.id, purpose: '2fa', orgId: tokenRow.organization_id });
    return { requires2FA: true, tempToken };
  }

  await query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);

  // Override organization_id/role with the token's target org — not the
  // user's `users.organization_id`, which may point at a different org.
  const targetUser: UserRow = {
    ...user,
    organization_id: tokenRow.organization_id,
    role: membership.role,
  };
  return buildAuthTokens(targetUser, org);
}

/**
 * Resends org access via a stale org_access_tokens row (used or expired) —
 * the row itself is never deleted on consume, only marked `used`, so its id
 * still tells us which organization the merchant was trying to reach. This
 * is the only path back in for a passwordless account: there's no password
 * to reset, and a generic "forgot password" would land on the user's
 * primary org anyway (same class of bug fixed in refreshToken()), not the
 * Tiendanube org the stale link pointed at.
 *
 * Deliberately silent on every "nothing to do" branch (unknown token id,
 * rate-limited, user no longer a member) — the caller always returns the
 * same generic success message regardless, so this endpoint can't be used
 * to probe whether a given token/org exists.
 */
export async function resendOrgAccessEmail(originalToken: string): Promise<void> {
  const tokenHash = hashToken(originalToken);

  const tokenResult = await query<{ id: string; user_id: string; organization_id: string }>(
    `SELECT id, user_id, organization_id FROM org_access_tokens WHERE token_hash = $1`,
    [tokenHash]
  );
  const tokenRow = tokenResult.rows[0];
  if (!tokenRow) return;

  // Max 1 resend per 5 min per organization (not per token id) — several
  // stale links for the same org all funnel into the same throttle, which is
  // the actual abuse surface (someone spamming the "Resend access" button).
  const rateLimitKey = `org-access-resend:${tokenRow.organization_id}`;
  const acquired = await redis.set(rateLimitKey, '1', 'EX', 300, 'NX');
  if (!acquired) return;

  const membershipResult = await query<{ id: string }>(
    'SELECT 1 as id FROM user_organizations WHERE user_id = $1 AND organization_id = $2',
    [tokenRow.user_id, tokenRow.organization_id]
  );
  if (!membershipResult.rows[0]) return;

  const orgResult = await query<{ name: string }>(
    'SELECT name FROM organizations WHERE id = $1',
    [tokenRow.organization_id]
  );
  const org = orgResult.rows[0];
  if (!org) return;

  // Generates a fresh token + sends the email — same mechanism as the
  // original magic link (fire-and-forget on SMTP failure).
  await sendOrgAccessLinkEmail(tokenRow.user_id, tokenRow.organization_id, org.name);
}

export async function disable2FA(userId: string, password: string): Promise<void> {
  const result = await query<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE id = $1',
    [userId]
  );
  const user = result.rows[0];
  if (!user) {
    throw new AppError(404, 'User not found', 'USER_NOT_FOUND');
  }

  const passwordMatch = await guardPasswordCheck(userId, () => bcrypt.compare(password, user.password_hash));
  if (!passwordMatch) {
    throw new AppError(401, 'Invalid password', 'INVALID_PASSWORD');
  }

  await query(
    `UPDATE users SET totp_enabled = false, totp_secret_encrypted = NULL, updated_at = NOW() WHERE id = $1`,
    [userId]
  );
  await query('DELETE FROM backup_codes WHERE user_id = $1', [userId]);
}
