/**
 * Reglas puras de Ajustes (web-58): zona horaria, acceso de cada persona y qué ve cada rol.
 * Sin React para poder probarlas (`settingsFormat.test.ts`).
 */

export type Role = 'owner' | 'admin' | 'member';

/** Clave de i18n del nombre del rol; un rol desconocido se muestra como Miembro (nunca en crudo). */
export function roleKey(role: string | undefined): string {
  return role === 'owner' || role === 'admin' ? `settings.roles.${role}` : 'settings.roles.member';
}

// ── Zona horaria ──────────────────────────────────────────────────────────────

const REGIONS_ES: Record<string, string> = {
  America: 'América',
  Europe: 'Europa',
  Africa: 'África',
  Atlantic: 'Atlántico',
  Pacific: 'Pacífico',
  Indian: 'Índico',
  Antarctica: 'Antártida',
  Arctic: 'Ártico',
};

/** Ciudades de la región con tilde en español (el identificador IANA no las lleva). */
const CITIES_ES: Record<string, string> = {
  Bogota: 'Bogotá',
  Panama: 'Panamá',
  Asuncion: 'Asunción',
  Mazatlan: 'Mazatlán',
  Merida: 'Mérida',
  Cancun: 'Cancún',
  Sao_Paulo: 'São Paulo',
};

/** "America/Bogota" → "América/Bogotá" (es) o "America/Bogota" (en); guiones bajos como espacios. */
export function zoneName(zone: string, language: string): string {
  const parts = zone.split('/');
  return parts
    .map((part, i) => {
      if (language === 'es') {
        if (i === 0 && REGIONS_ES[part]) return REGIONS_ES[part];
        if (i > 0 && CITIES_ES[part]) return CITIES_ES[part];
      }
      return part.replace(/_/g, ' ');
    })
    .join('/');
}

/** Desfase de la zona en esa fecha: "UTC−5", "UTC+5:30", "UTC+0". `null` si la zona no es válida. */
export function utcOffset(zone: string, date: Date): string | null {
  let name: string | undefined;
  try {
    name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(date)
      .find((p) => p.type === 'timeZoneName')?.value;
  } catch {
    return null;
  }
  if (!name) return null;
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!m) return 'UTC+0';
  const hours = String(Number(m[2]));
  const minutes = m[3] === '00' ? '' : `:${m[3]}`;
  return `UTC${m[1] === '-' ? '−' : '+'}${hours}${minutes}`;
}

/** "América/Bogotá · UTC−5". Una zona que el navegador no conoce se muestra tal cual. */
export function formatTimeZone(zone: string, language: string, date: Date): string {
  const offset = utcOffset(zone, date);
  return offset ? `${zoneName(zone, language)} · ${offset}` : zone;
}

export interface TimeZoneOption {
  value: string;
  label: string;
}

/**
 * Todas las zonas del navegador (`Intl.supportedValuesOf`), más la guardada si no está en la lista
 * (se conserva y se muestra igual). Orden alfabético por etiqueta.
 */
export function timeZoneOptions(saved: string | null | undefined, language: string, date: Date, all?: readonly string[]): TimeZoneOption[] {
  const zones = new Set(all ?? supportedZones());
  if (saved) zones.add(saved);
  return [...zones]
    .map((z) => ({ value: z, label: formatTimeZone(z, language, date) }))
    .sort((a, b) => a.label.localeCompare(b.label, language));
}

function supportedZones(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] };
  const list = intl.supportedValuesOf ? intl.supportedValuesOf('timeZone') : [];
  // Algunos navegadores no incluyen "UTC" en la lista
  return list.includes('UTC') ? list : ['UTC', ...list];
}

/** Búsqueda sin tildes ni mayúsculas sobre la etiqueta y el identificador. */
export function filterTimeZones(options: readonly TimeZoneOption[], query: string): TimeZoneOption[] {
  const q = fold(query.trim());
  if (!q) return [...options];
  return options.filter((o) => fold(o.label).includes(q) || fold(o.value.replace(/_/g, ' ')).includes(q));
}

function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// ── Equipo ────────────────────────────────────────────────────────────────────

export interface MemberLike {
  id: string;
  role: string;
  pending: boolean;
}

/** "Pendiente" según la API (`pending`: nunca entró, sin verificar, no es la dueña); si no, "Activo". */
export function accessState(m: Pick<MemberLike, 'pending' | 'role'>): 'pending' | 'active' {
  return m.pending && m.role !== 'owner' ? 'pending' : 'active';
}

// ── Permisos (lo que deja la API) ─────────────────────────────────────────────

export interface SettingsPermissions {
  /** PUT /api/organization: owner/admin. */
  editBusiness: boolean;
  /** POST /members/invite: owner/admin. */
  invite: boolean;
  /** Roles que puede invitar (canInviteRole). */
  invitableRoles: Role[];
  /** PUT /members/:id/role: solo owner. */
  changeRoles: boolean;
  /** Crear, entrar y borrar subcuentas: owner/admin. */
  manageSubAccounts: boolean;
  /** POST /api/account/export-data: owner/admin. */
  exportData: boolean;
  /** POST /api/account/delete, /cancel, /confirm: solo owner. */
  deleteAccount: boolean;
  /** /api/organization/api-keys: owner/admin y plan Enterprise. */
  apiKeys: boolean;
}

export function settingsPermissions(role: string | undefined, enterprise: boolean): SettingsPermissions {
  const owner = role === 'owner';
  const manager = owner || role === 'admin';
  return {
    editBusiness: manager,
    invite: manager,
    invitableRoles: owner ? ['member', 'admin'] : manager ? ['member'] : [],
    changeRoles: owner,
    manageSubAccounts: manager,
    exportData: manager,
    deleteAccount: owner,
    apiKeys: manager && enterprise,
  };
}

/**
 * Acciones del menú de una persona (la API): cambiar el rol solo la dueña y nunca sobre la dueña;
 * quitar, dueña y admin, nunca a la dueña ni a uno mismo; reenviar, si está pendiente y el rol se
 * puede invitar.
 */
export function memberActions(
  viewer: { id: string; role: string | undefined },
  target: MemberLike,
): { changeRole: boolean; remove: boolean; resend: boolean } {
  const perms = settingsPermissions(viewer.role, false);
  const isOwnerTarget = target.role === 'owner';
  const self = viewer.id === target.id;
  return {
    changeRole: perms.changeRoles && !isOwnerTarget && !self,
    remove: perms.invite && !isOwnerTarget && !self,
    resend: accessState(target) === 'pending' && perms.invitableRoles.includes(target.role as Role),
  };
}

/** "{N} de {M}" de subcuentas; `null` = ilimitadas. */
export function subAccountLimit(limit: number): number | null {
  return Number.isFinite(limit) ? limit : null;
}

/** Días que le quedan a una exportación lista (como antes: hacia arriba, mínimo 0). */
export function daysLeft(expiresAt: string | null, now: number): number {
  if (!expiresAt) return 0;
  const diff = new Date(expiresAt).getTime() - now;
  return Math.max(0, Math.ceil(diff / (24 * 60 * 60 * 1000)));
}

/** Confirmación de borrar una subcuenta: la misma comparación que la API (sin mayúsculas ni espacios en los extremos). */
export function confirmMatches(typed: string, name: string): boolean {
  return typed.trim().toLowerCase() === name.trim().toLowerCase() && typed.trim() !== '';
}

/** "marzo de 2026" / "March 2026", en la zona de la organización. */
export function formatMonthYear(iso: string, timeZone: string | undefined, language: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(language === 'es' ? 'es' : 'en-US', {
    month: 'long',
    year: 'numeric',
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/** Borrado de cuenta programado, tal como lo usa la pantalla Datos y cuenta. */
export interface DeletionRequest {
  id: string;
  status: 'pending' | 'cancelled' | 'completed';
  scheduled_at: string;
  reason: string | null;
}

/**
 * Normaliza la respuesta de la API de borrado (web-85). `POST /api/account/delete` respondía
 * `scheduledAt` (camelCase) y `GET /delete/status` `scheduled_at`: la pantalla leía `scheduled_at`
 * → `undefined` → `formatOrgDate` reventaba (`undefined.getTime()`). Acepta ambas formas y
 * devuelve null si no hay una fecha válida (nunca se renderiza una solicitud sin fecha).
 */
export function normalizeDeletionRequest(raw: unknown): DeletionRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const at = typeof r.scheduled_at === 'string' ? r.scheduled_at : typeof r.scheduledAt === 'string' ? r.scheduledAt : null;
  if (!at || Number.isNaN(new Date(at).getTime())) return null;
  const status = r.status === 'cancelled' || r.status === 'completed' ? r.status : 'pending';
  return {
    id: typeof r.id === 'string' ? r.id : '',
    status,
    scheduled_at: at,
    reason: typeof r.reason === 'string' ? r.reason : null,
  };
}
