/** web-83: respuestas de `/api/admin/finance/*` (las arma `admin-finance.service.ts`). */
import type { AiCostRow } from '../financeFormat';

export interface Period {
  from: string;
  to: string;
  timezone: string;
}

export interface OrgRef {
  id: string;
  name: string;
  plan: string;
}

export interface Summary {
  period: Period & { currency: string };
  mrr: {
    mrrUsd: number;
    arrUsd: number;
    payingCustomers: number;
    unknownIntervalCustomers: number;
    arpaUsd: number | null;
    movements: {
      startMrrUsd: number;
      endMrrUsd: number;
      newMrrUsd: number;
      churnedMrrUsd: number;
      expansionMrrUsd: number;
      contractionMrrUsd: number;
      newCustomers: number;
      churnedCustomers: number;
      startCustomers: number;
      customerChurnPercent: number | null;
      mrrChurnPercent: number | null;
    } | null;
    series: Array<{
      month: string;
      mrrUsd: number;
      customers: number;
      newMrrUsd: number;
      churnedMrrUsd: number;
      expansionMrrUsd: number;
      contractionMrrUsd: number;
    }>;
  };
  revenue: {
    db: { invoicesUsd: number; addonsUsd: number; refundsUsd: number; grossUsd: number; netUsd: number };
    stripe: { measured: boolean; reason?: string; grossUsd?: number; feeUsd?: number; refundsUsd?: number; netUsd?: number };
    addonsUsd: number;
    netRevenueUsd: number;
    netSource: 'stripe' | 'db';
  };
  customers: {
    payingByPlan: Array<{ plan: string; count: number }>;
    payingTotal: number;
    trial: number;
    trialWithCard: number;
    trialConversion: { converted: number; expiredUnpaid: number; percent: number | null };
    churned: Array<OrgRef & { at: string; reason: string | null }>;
    scheduledCancellations: Array<OrgRef & { cancelAt: string }>;
  };
  aiCost: {
    totalUsd: number;
    byoUsd: number;
    /** web-88: costo de IA de las cuentas internas de GenSmart (fuera del total y del margen). Falta en una API anterior. */
    internalUsd?: number;
    internalOrgs?: Array<{ id: string; name: string; costUsd: number }>;
    responses: number;
    responsesWithoutCost: number;
    byModel: Array<{ model: string; costUsd: number; responses: number }>;
    internalTasks: { measured: boolean; reason: string };
  };
  commissions: { byStatus: Record<'pending' | 'approved' | 'paid' | 'voided', number>; countedUsd: number };
  margin: { usd: number; percent: number | null; tone: 'ok' | 'warn' | 'err' | 'none'; targetPercent: number };
  daily: Array<{ day: string; revenueUsd: number; aiCostUsd: number }>;
  notMeasured: Array<{ key: string; reason: string }>;
}

export interface OrgFinanceRow {
  id: string;
  name: string;
  plan: string;
  interval: string | null;
  intervalKnown: boolean;
  status: string;
  partner: { id: string; name: string } | null;
  mrrUsd: number;
  netRevenueUsd: number;
  aiCostUsd: number;
  aiCostPercentOfPlan: number | null;
  commissionUsd: number;
  marginUsd: number;
  marginPercent: number | null;
  byo: boolean;
  messagesUsed: number;
  messagesLimit: number | null;
  messagesPercent: number | null;
  conversations: number;
  lastUseAt: string | null;
}

export interface OrgFinanceList {
  period: Period;
  items: OrgFinanceRow[];
  total: number;
  page: number;
  limit: number;
  topCost: OrgFinanceRow[];
  messagesMonth: string;
}

export interface AiCosts {
  period: Period;
  rows: AiCostRow[];
  daily: Array<{ day: string; aiCostUsd: number }>;
  internalTasks: { measured: boolean; reason: string };
}

export interface PartnerFinance {
  id: string;
  name: string;
  code: string;
  status: string;
  referredCustomers: number;
  referredPaying: number;
  referredMrrUsd: number;
  referredRevenueUsd: number;
  commissions: Record<'pending' | 'approved' | 'paid' | 'voided', number>;
  netAfterCommissionUsd: number;
}

export interface Health {
  period: Period;
  inactive14: Array<OrgRef & { lastUseAt: string | null; daysWithoutConversations: number | null }>;
  inactive7: Array<OrgRef & { lastUseAt: string | null; daysWithoutConversations: number | null }>;
  trialsWithoutAgent: Array<OrgRef & { trialEndsAt: string | null; agents: number; connectedAgents: number }>;
  trialsWithoutChannel: Array<OrgRef & { trialEndsAt: string | null; agents: number; connectedAgents: number }>;
  agents: { created: number; activeLast7Days: number; activePercent: number | null };
  quota: { month: string; orgs: Array<OrgRef & { used: number; limit: number; percent: number }> };
  conversations: {
    total: number;
    handedOff: number;
    handoffPercent: number | null;
    aiOnly: number;
    aiOnlyPercent: number | null;
    daily: Array<{ day: string; total: number; handedOff: number; aiOnly: number }>;
  };
}

export interface Cohorts {
  months: number;
  firstMonth: string;
  lastMonth: string;
  cohorts: Array<{ cohort: string; size: number; retention: Array<number | null>; paying: Array<number | null> }>;
}
