/**
 * web-79: quién invita en la página de invitación del socio (`/partner/CODIGO`, `/en/partner/CODIGO`; web-80).
 *
 * La lee el servidor del sitio (GET /api/partners/invite/:code) y la pinta en el HTML. Solo un socio
 * APROBADO devuelve datos, y solo su nombre (sin logo, decisión de Nilson): el de su ficha publicada del
 * directorio o, sin ficha, el de Admin › Socios. Nunca el correo ni otro dato privado.
 *
 * Código inexistente, con formato inválido o de un socio no aprobado: `partner: null`, con la misma
 * consulta (un código inválido se busca como '' y no encuentra nada) para no responder más rápido.
 */
import { normalizePartnerCode, type PartnerInviteInfo, type PartnerInviteResponse } from '@gensmart/shared';
import { query } from '../config/database';
import { getTrialDurationDays } from './auth.service';

export interface InviteRow {
  display_name: string;
  profile_name: string | null;
}

/** El nombre de la ficha publicada del socio (la primera por orden, si tuviera más de una) o el suyo. */
export const PARTNER_INVITE_SQL = `SELECT p.display_name, d.name AS profile_name
  FROM partners p
  LEFT JOIN LATERAL (
    SELECT dp.name FROM partner_directory_profiles dp
    WHERE dp.partner_id = p.id AND dp.published
    ORDER BY dp.sort_order, dp.created_at
    LIMIT 1
  ) d ON TRUE
  WHERE p.code = $1 AND p.status = 'approved'`;

/** Máximo de caracteres del nombre que se pinta. */
export const INVITE_NAME_MAX = 120;

export function toInviteInfo(row: InviteRow): PartnerInviteInfo | null {
  const name = (row.profile_name?.trim() || row.display_name?.trim() || '').slice(0, INVITE_NAME_MAX);
  return name ? { name } : null;
}

export interface InviteDeps {
  query: (sql: string, params: unknown[]) => Promise<{ rows: InviteRow[] }>;
  trialDays: () => Promise<number>;
}

const defaultDeps = (): InviteDeps => ({
  query: (sql, params) => query<InviteRow>(sql, params),
  trialDays: getTrialDurationDays,
});

export async function getPartnerInvite(rawCode: string, deps: InviteDeps = defaultDeps()): Promise<PartnerInviteResponse> {
  const code = normalizePartnerCode(rawCode) ?? '';
  const [res, trialDays] = await Promise.all([deps.query(PARTNER_INVITE_SQL, [code]), deps.trialDays()]);
  const row = code ? res.rows[0] : undefined;
  return { partner: row ? toInviteInfo(row) : null, trialDays };
}
