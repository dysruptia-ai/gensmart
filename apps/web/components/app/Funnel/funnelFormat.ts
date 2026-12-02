/** Embudo (web-56): lo que devuelve `/api/funnel?limit=` y las cuentas del tablero, sin React. */
import type { FunnelStage } from '../Contacts/types';

export interface PipelineContact {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  avatar_url: string | null;
  ai_score: number | null;
  ai_service: string | null;
  source_channel: string | null;
  agent_name: string | null;
  funnel_stage: string;
  created_at: string;
}

export interface PipelineStage {
  id: FunnelStage;
  name: string;
  contacts: PipelineContact[];
  /** Total de la etapa (no solo lo cargado). */
  count: number;
  nextCursor: string | null;
}

export interface PipelineResponse {
  stages: PipelineStage[];
  total: number;
  limit: number;
}

export interface FunnelStatsData {
  totalLeads: number;
  totalOpportunities: number;
  totalCustomers: number;
  conversionLeadToOpp: number;
  conversionOppToCustomer: number;
  avgScore: number;
}

/** Tarjetas por columna en cada página. */
export const PIPELINE_PAGE = 20;

export function pipelinePath(agentId: string | null, stage?: FunnelStage, cursor?: string): string {
  const q = new URLSearchParams({ limit: String(PIPELINE_PAGE) });
  if (agentId) q.set('agentId', agentId);
  if (stage) q.set('stage', stage);
  if (cursor) q.set('cursor', cursor);
  return `/api/funnel?${q.toString()}`;
}

/** "Ver más": agrega la página siguiente a su columna, sin repetir tarjetas que ya están en el tablero. */
export function appendPage(stages: PipelineStage[], page: PipelineStage): PipelineStage[] {
  const onBoard = new Set(stages.flatMap((s) => s.contacts.map((c) => c.id)));
  return stages.map((s) =>
    s.id === page.id
      ? { ...s, count: page.count, nextCursor: page.nextCursor, contacts: [...s.contacts, ...page.contacts.filter((c) => !onBoard.has(c.id))] }
      : s
  );
}

/** Mover (arrastrar o "Mover a"), como producción: sale de su columna y entra arriba de la otra; las cuentas cambian ya. */
export function moveContact(stages: PipelineStage[], contactId: string, from: FunnelStage, to: FunnelStage): PipelineStage[] {
  if (from === to) return stages;
  const contact = stages.find((s) => s.id === from)?.contacts.find((c) => c.id === contactId);
  if (!contact) return stages;
  return stages.map((s) => {
    if (s.id === from) return { ...s, count: Math.max(0, s.count - 1), contacts: s.contacts.filter((c) => c.id !== contactId) };
    if (s.id === to) return { ...s, count: s.count + 1, contacts: [{ ...contact, funnel_stage: to }, ...s.contacts] };
    return s;
  });
}

/** Cuántas tarjetas de la columna faltan por cargar. */
export function remaining(stage: PipelineStage): number {
  return Math.max(0, stage.count - stage.contacts.length);
}

export function totalOf(stages: PipelineStage[]): number {
  return stages.reduce((n, s) => n + s.count, 0);
}

/** Nombre de la tarjeta: el nombre, o el teléfono o el correo. */
export function cardName(c: Pick<PipelineContact, 'name' | 'phone' | 'email'>, fallback: string): string {
  return c.name?.trim() || c.phone || c.email || fallback;
}

/** La línea de abajo del nombre: el correo, o el teléfono (como producción). */
export function cardSubline(c: Pick<PipelineContact, 'phone' | 'email'>): string | null {
  return c.email ?? c.phone ?? null;
}
