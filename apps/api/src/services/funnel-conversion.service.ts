/**
 * web-77: conversión del Embudo por recorrido, no por la foto de hoy.
 * "Llegó a una etapa" = está hoy en ella o en una posterior, o el historial (contact_stage_history,
 * migración 099) dice que pasó por ella o por una posterior. Así un contacto que pasó por Oportunidad
 * y ya es Cliente cuenta para "pasan a oportunidad" y para "se vuelven clientes".
 */
export const FUNNEL_ORDER = ['lead', 'opportunity', 'customer'] as const;

export interface ReachCounts {
  total: number;
  reachedOpportunity: number;
  reachedCustomer: number;
}

export function conversionFromReach(c: ReachCounts): { leadToOpp: number; oppToCustomer: number } {
  const pct = (part: number, whole: number) => (whole > 0 ? Math.round((Math.min(part, whole) / whole) * 100) : 0);
  return {
    leadToOpp: pct(c.reachedOpportunity, c.total),
    oppToCustomer: pct(c.reachedCustomer, c.reachedOpportunity),
  };
}

/** SQL: cuenta por organización. $1 = organization_id. */
export const REACH_SQL = `
  WITH reach AS (
    SELECT c.id,
           (c.funnel_stage IN ('opportunity', 'customer')
             OR EXISTS (SELECT 1 FROM contact_stage_history h
                         WHERE h.contact_id = c.id AND h.to_stage IN ('opportunity', 'customer'))) AS opp,
           (c.funnel_stage = 'customer'
             OR EXISTS (SELECT 1 FROM contact_stage_history h
                         WHERE h.contact_id = c.id AND h.to_stage = 'customer')) AS cust
    FROM contacts c
    WHERE c.organization_id = $1
  )
  SELECT COUNT(*)::int AS total,
         (COUNT(*) FILTER (WHERE opp OR cust))::int AS reached_opportunity,
         (COUNT(*) FILTER (WHERE cust))::int AS reached_customer
  FROM reach`;
