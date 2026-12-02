/** Hoy (web-55): lo que devuelven `/api/dashboard/*`, y `/api/conversations/counts`. */

export interface TodayStats {
  /** web-55: "Para hoy", en la zona de la organización. */
  forToday: {
    timeZone: string;
    appointments: { count: number; nextAt: string | null };
    hotLeads: { count: number; minScore: number };
  };
  leads: { today: number; todayChange: number; week: number; weekChange: number; month: number; monthChange: number };
  activeConversations: number;
  avgLeadScore: number;
  /** `resetsOn` (web-55b): AAAA-MM-DD en que se reinicia el contador (día 1 del mes siguiente). */
  messages: { used: number; limit: number; percent: number; resetsOn?: string };
}

export interface InboxCounts {
  needs: number;
}

export type LeadsPeriod = '7d' | '30d' | '90d';
export const LEADS_PERIODS: readonly LeadsPeriod[] = ['7d', '30d', '90d'];

export interface LeadsChartData {
  period: LeadsPeriod;
  data: Array<{ date: string; count: number }>;
}

export type FunnelStage = 'lead' | 'opportunity' | 'customer';

export interface FunnelOverview {
  stages: Array<{ stage: string; count: number; percent: number }>;
  total: number;
}

export interface TopAgent {
  id: string;
  name: string;
  avatarUrl: string | null;
  avatarInitials: string | null;
  status: string;
  conversationCount: number;
  contactCount: number;
  avgScore: number | null;
}

export interface RecentLead {
  id: string;
  name: string | null;
  email: string | null;
  score: number | null;
  service: string | null;
  createdAt: string;
  agentName: string | null;
  agentId: string | null;
}
