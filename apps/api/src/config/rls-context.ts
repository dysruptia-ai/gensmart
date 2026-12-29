/**
 * web-111: contexto de organización de cada consulta (segunda capa de aislamiento, RLS de PostgreSQL).
 *
 * Cada petición o trabajo corre dentro de uno de estos contextos y `config/database.ts` lo aplica en la
 * conexión que ejecuta la consulta:
 * - `withOrgContext(orgId, fn)`: solo se ven y se escriben las filas de esa organización.
 * - `withSystemContext(reason, fn)`: se ven todas. Para Admin, tareas globales y la búsqueda inicial de un
 *   webhook que todavía no sabe la organización. Siempre explícito y con motivo.
 *
 * Nunca hay un contexto de sistema por defecto: sin contexto, la consulta se registra (`[rls] consulta sin
 * contexto`) y en desarrollo falla.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export type RlsScope =
  | { kind: 'org'; orgId: string }
  | { kind: 'system'; reason: string };

interface Store {
  scope: RlsScope | null;
  /** Ruta o worker donde empezó todo (solo para el aviso de "sin contexto"). */
  origin: string | null;
}

const storage = new AsyncLocalStorage<Store>();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function currentScope(): RlsScope | null {
  return storage.getStore()?.scope ?? null;
}

export function currentOrigin(): string | null {
  return storage.getStore()?.origin ?? null;
}

/** Ejecuta `fn` (y todo lo asíncrono que salga de ella) con el contexto de una organización. */
export function withOrgContext<T>(orgId: string, fn: () => T): T {
  if (!UUID_RE.test(orgId)) throw new Error('withOrgContext: organization id is not a UUID');
  return storage.run({ scope: { kind: 'org', orgId }, origin: currentOrigin() }, fn);
}

/** Ejecuta `fn` viendo todas las organizaciones. `reason` dice por qué es legítimo. */
export function withSystemContext<T>(reason: string, fn: () => T): T {
  if (!reason) throw new Error('withSystemContext: a reason is required');
  return storage.run({ scope: { kind: 'system', reason }, origin: currentOrigin() }, fn);
}

/** Anota de dónde viene el trabajo (ruta o worker) SIN darle contexto. */
export function withOrigin<T>(origin: string, fn: () => T): T {
  return storage.run({ scope: currentScope(), origin }, fn);
}

/** Envuelve una función para que siempre corra con contexto de sistema. */
export function systemScoped<A extends unknown[], R>(reason: string, fn: (...args: A) => R): (...args: A) => R {
  return (...args: A): R => withSystemContext(reason, () => fn(...args));
}

/**
 * Conserva el contexto actual en un callback que se llamará desde otro sitio (streams, eventos). multer,
 * por ejemplo, llama a `next` desde los eventos del cuerpo de la petición, donde el contexto ya se perdió.
 */
export function bindContext<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const store = storage.getStore();
  return store ? (...args: A): R => storage.run(store, () => fn(...args)) : fn;
}

// ── Consultas sin contexto ─────────────────────────────────────────────────────────────────────────

const REPORT_EVERY_MS = 10 * 60 * 1000;
/** Tope de orígenes distintos en memoria. */
const MAX_ORIGINS = 500;

interface MissingEntry {
  count: number;
  lastReportAt: number;
}

const missing = new Map<string, MissingEntry>();
let missingTotal = 0;

export type MissingContextMode = 'warn' | 'error';

/** `RLS_MISSING_CONTEXT` manda; si no, aviso en producción y error en lo demás. */
export function missingContextMode(): MissingContextMode {
  const explicit = process.env['RLS_MISSING_CONTEXT'];
  if (explicit === 'warn' || explicit === 'error') return explicit;
  return process.env['NODE_ENV'] === 'production' ? 'warn' : 'error';
}

export function missingContextStats(): { total: number; byOrigin: Record<string, number> } {
  return { total: missingTotal, byOrigin: Object.fromEntries([...missing].map(([k, v]) => [k, v.count])) };
}

export function resetMissingContextStats(): void {
  missing.clear();
  missingTotal = 0;
}

const INTERNAL_FRAME = /config[\\/](rls-context|database)\.|node_modules|node:internal|\(node:/;

export class MissingRlsContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MissingRlsContextError';
  }
}

/**
 * Registra una consulta sin contexto. Nunca escribe el texto de la consulta ni sus valores: solo la ruta o
 * worker y las primeras líneas de la pila. En modo `error` lanza, salvo en una prueba que usa un servicio
 * directamente: sin origen no hay ruta ni worker que revisar, el punto de entrada es la prueba.
 */
export function reportMissingContext(): void {
  const previousLimit = Error.stackTraceLimit;
  Error.stackTraceLimit = 25;
  const stack = new Error().stack ?? '';
  Error.stackTraceLimit = previousLimit;

  const frames = stack.split('\n').slice(1).map((l) => l.trim()).filter((l) => !INTERNAL_FRAME.test(l));
  const site = (frames[0] ?? 'unknown').replace(/^at (async )?/, '');
  const key = `${currentOrigin() ?? '-'} | ${site}`;

  missingTotal += 1;
  let entry = missing.get(key);
  if (!entry) {
    if (missing.size >= MAX_ORIGINS) missing.delete(missing.keys().next().value as string);
    entry = { count: 0, lastReportAt: 0 };
    missing.set(key, entry);
  }
  entry.count += 1;

  if (missingContextMode() === 'error') {
    const drivenByTest = process.env['NODE_TEST_CONTEXT'] !== undefined && currentOrigin() === null;
    if (drivenByTest) return;
    throw new MissingRlsContextError(
      `[rls] consulta sin contexto: usa withOrgContext o withSystemContext (origen: ${currentOrigin() ?? '-'}; ${site})`
    );
  }

  const now = Date.now();
  if (now - entry.lastReportAt >= REPORT_EVERY_MS) {
    entry.lastReportAt = now;
    console.warn(
      `[rls] consulta sin contexto origen="${currentOrigin() ?? '-'}" veces=${entry.count} total=${missingTotal} pila="${frames.slice(0, 4).join(' < ')}"`
    );
  }
}
