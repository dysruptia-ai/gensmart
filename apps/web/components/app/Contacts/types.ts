/** Contactos y ficha (web-55): lo que devuelve `/api/contacts`. */

export type FunnelStage = 'lead' | 'opportunity' | 'customer';
export const FUNNEL_STAGES: readonly FunnelStage[] = ['lead', 'opportunity', 'customer'];

export interface ContactListItem {
  id: string;
  agent_id: string | null;
  agent_name: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  avatar_url: string | null;
  ai_score: number | null;
  ai_service: string | null;
  funnel_stage: string;
  source_channel: string | null;
  created_at: string;
}

export interface ContactsResponse {
  contacts: ContactListItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  /** web-55: todos los contactos de la organización contra el límite del plan (null = ilimitado). */
  usage?: { used: number; limit: number | null };
}

export interface Contact extends ContactListItem {
  ai_summary: string | null;
  funnel_updated_at: string | null;
  ai_scored_at?: string | null;
  custom_variables: Record<string, unknown>;
  tags: string[];
  notes: string | null;
  updated_at: string;
}

export interface ContactConversation {
  id: string;
  agent_id: string | null;
  agent_name: string | null;
  channel: string;
  status: string;
  message_count: number;
  last_message_at: string | null;
  created_at: string;
  closed_outcome?: string | null;
}

export interface TimelineEvent {
  type: string;
  description: string;
  date: string;
  metadata?: Record<string, unknown>;
}
