/** Lo que devuelve `GET /api/training` y `GET /api/training/causes/:id` (web-54). */

export type TrainingPeriodKey = '7d' | '30d' | '90d';
export const TRAINING_PERIODS: readonly TrainingPeriodKey[] = ['7d', '30d', '90d'];
export const DEFAULT_TRAINING_PERIOD: TrainingPeriodKey = '30d';

export function parseTrainingPeriod(value: string | null): TrainingPeriodKey {
  return value && (TRAINING_PERIODS as readonly string[]).includes(value) ? (value as TrainingPeriodKey) : DEFAULT_TRAINING_PERIOD;
}

export type CauseStatus = 'open' | 'published' | 'dismissed';

export interface CauseListItem {
  id: string;
  title: string;
  summary: string;
  status: CauseStatus;
  count: number;
  publishedVersion: number | null;
}

export interface CauseEffect {
  before: number;
  after: number;
  daysAfter: number;
  measuring: boolean;
}

export interface VersionEffect {
  version: number;
  publishedAt: string;
  publishedBy: string | null;
  restoredFromVersion: number | null;
  causes: Array<{ id: string; title: string; effect: CauseEffect }>;
  /** web-54b: reglas quitadas en esta versión. */
  removed: Array<{ id: string; title: string }>;
}

export interface TrainingMetrics {
  period: { key: TrainingPeriodKey; start: string; end: string; timeZone: string };
  previous: { start: string; end: string };
  askedHelp: number;
  prevAskedHelp: number;
  conversations: number;
  resolvedAlone: number;
  resolvedAlonePct: number | null;
  /** web-76: el cliente pidió hablar con una persona (fuera de askedHelp y del %). */
  customerAsked?: number;
  months: Array<{ year: number; month: number; count: number }>;
}

export interface TrainingAgentOption {
  id: string;
  name: string;
  askedHelp: number;
}

export interface TrainingOverview {
  agents: TrainingAgentOption[];
  agentId: string | null;
  agentName?: string;
  timeZone: string;
  analysisAllowed: boolean;
  canEdit: boolean;
  handoffEnabled?: boolean;
  lastRunAt?: string | null;
  pendingAnalysis?: boolean;
  nextVersion?: number;
  /** web-54b: el bloque de Entrenamiento del prompt se editó a mano. */
  trainingBlockEdited?: boolean;
  metrics?: TrainingMetrics;
  causes?: CauseListItem[];
  versions?: VersionEffect[];
}

export interface TrainingCause {
  id: string;
  agentId: string;
  title: string;
  summary: string;
  pattern: string;
  ruleDraft: string;
  publishedRule: string | null;
  status: CauseStatus;
  publishedVersion: number | null;
  publishedAt: string | null;
  dismissedAt: string | null;
  createdAt: string;
}

export interface CauseExample {
  conversationId: string;
  at: string;
  channel: string;
  summary: string;
}

export interface CauseDetailResponse {
  cause: TrainingCause;
  count: number;
  examples: CauseExample[];
  effect: CauseEffect | null;
}
