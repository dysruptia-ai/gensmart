import { Client, Pool, PoolClient, Query, type QueryConfig, type QueryResult } from 'pg';
import { env } from './env';
import { currentScope, reportMissingContext, withSystemContext, type RlsScope } from './rls-context';

/**
 * web-111: cada consulta lleva su contexto de organización (ver `rls-context.ts`).
 *
 * `ContextQuery` manda en el mismo envío a PostgreSQL un `set_config(..., true)` y la consulta, antes de un
 * único Sync. PostgreSQL trata todo lo que va hasta el Sync como una sola transacción, así que:
 * - no hay ida y vuelta extra a la base;
 * - el ajuste es local a esa transacción: al terminar (bien o mal) desaparece, y no puede pasar a la
 *   siguiente consulta que use la conexión.
 * Dentro de una transacción abierta con BEGIN, el ajuste dura hasta su COMMIT o ROLLBACK, y cada consulta lo
 * vuelve a poner.
 */

const PRELUDE_NAME = 'gs_rls_ctx';
const PRELUDE_SQL = "SELECT set_config('app.current_org_id', $1, true), set_config('app.rls_bypass', $2, true)";

/** Lo que se usa del protocolo de `pg` (no está en sus tipos). */
interface WireConnection {
  parse(msg: { text: string; name: string }): void;
  bind(msg: { portal: string; statement: string; values: string[] }): void;
  execute(msg: { portal: string; rows: number }): void;
}

type Callback = (err: Error | undefined, result: QueryResult) => void;

interface QueryInternals {
  callback?: Callback;
  prepare(connection: WireConnection): void;
  handleDataRow(msg: unknown): void;
  handleCommandComplete(msg: unknown, connection: WireConnection): void;
}

/** Conexiones donde el `set_config` ya quedó preparado: solo se analiza una vez por conexión. */
const prepared = new WeakSet<object>();
const base = Query.prototype as unknown as QueryInternals;

class ContextQuery extends Query {
  private preludePending = true;

  constructor(
    private readonly scope: RlsScope | null,
    config: string | QueryConfig,
    values?: unknown[]
  ) {
    super(config as string, values);
  }

  /** Siempre el protocolo extendido: el simple no admite los dos pasos en un mismo envío. */
  requiresPreparation(): boolean {
    return true;
  }

  prepare(connection: WireConnection): void {
    if (!prepared.has(connection)) connection.parse({ text: PRELUDE_SQL, name: PRELUDE_NAME });
    connection.bind({
      portal: '',
      statement: PRELUDE_NAME,
      values: [this.scope?.kind === 'org' ? this.scope.orgId : '', this.scope?.kind === 'system' ? 'on' : ''],
    });
    connection.execute({ portal: '', rows: 0 });
    base.prepare.call(this, connection);
  }

  // Las primeras respuestas son las del set_config: no son resultado de la consulta
  handleDataRow(msg: unknown): void {
    if (this.preludePending) return;
    base.handleDataRow.call(this, msg);
  }

  handleCommandComplete(msg: unknown, connection: WireConnection): void {
    if (this.preludePending) {
      this.preludePending = false;
      prepared.add(connection);
      return;
    }
    base.handleCommandComplete.call(this, msg, connection);
  }
}

/** BEGIN, COMMIT, ROLLBACK… van solos: en una transacción fallida, el ajuste impediría hasta el ROLLBACK. */
const TRANSACTION_CONTROL = /^\s*(BEGIN|START\s+TRANSACTION|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|END|ABORT|SET)\b/i;

const isSubmittable = (q: unknown): q is Query => typeof (q as { submit?: unknown } | null)?.submit === 'function';
const setCallback = (q: Query, cb: Callback): void => {
  (q as unknown as QueryInternals).callback = cb;
};

/** Cliente de una transacción (`getClient`): cada consulta aplica el contexto del momento en que se llama. */
export class ContextClient extends Client {
  /** Hay un contexto puesto en la transacción abierta. */
  private contextSet = false;

  // @ts-expect-error -- las sobrecargas de pg se reducen a (texto | config, valores), lo único que usa la app
  override query(config: string | QueryConfig | Query, values?: unknown[]): Promise<QueryResult> | Query {
    if (isSubmittable(config)) return super.query(config);
    const text = typeof config === 'string' ? config : config.text;
    if (TRANSACTION_CONTROL.test(text)) {
      if (/^\s*(COMMIT|END|ROLLBACK|ABORT)\b(?!\s+TO\b)/i.test(text)) this.contextSet = false;
      return super.query(config as string, values);
    }
    const scope = currentScope();
    try {
      if (!scope) reportMissingContext();
    } catch (err) {
      return Promise.reject(err as Error);
    }
    // Sin contexto y sin nada que borrar: la consulta tal cual
    if (!scope && !this.contextSet) return super.query(config as string, values);
    // Sin contexto pero con uno puesto en esta transacción: se manda vacío para borrarlo
    this.contextSet = scope !== null;
    const q = new ContextQuery(scope, config, values);
    return new Promise<QueryResult>((resolve, reject) => {
      setCallback(q, (err, result) => (err ? reject(err) : resolve(result)));
      super.query(q);
    }).catch((err: Error) => {
      // Como hace pg: la pila lleva a quien hizo la consulta y no al socket
      Error.captureStackTrace(err);
      throw err;
    });
  }
}

/**
 * El contexto se toma al llamar a `query()`, no al obtener la conexión: si el pool está lleno, la conexión
 * llega desde la petición que la suelta, que puede ser de otra organización.
 */
export class ContextPool extends Pool {
  // @ts-expect-error -- igual que en ContextClient
  override async query(config: string | QueryConfig, values?: unknown[]): Promise<QueryResult> {
    const scope = currentScope();
    if (!scope) reportMissingContext();
    const q = scope ? new ContextQuery(scope, config, values) : new Query(config as string, values);

    const client = await this.connect();
    return new Promise<QueryResult>((resolve, reject) => {
      let released = false;
      const finish = (err: Error | undefined, result?: QueryResult): void => {
        client.removeListener('error', onError);
        if (released) return;
        released = true;
        client.release(err);
        if (err) reject(err);
        else resolve(result as QueryResult);
      };
      const onError = (err: Error): void => finish(err);
      client.once('error', onError);
      setCallback(q, finish);
      client.query(q);
    });
  }
}

export const pool = new ContextPool({
  connectionString: env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
  Client: ContextClient as unknown as new () => Client,
  // - jit=off: las políticas suben el costo ESTIMADO de las consultas y PostgreSQL compilaría cada una
  //   (100-200 ms) para ahorrar menos de lo que cuesta.
  // - web-111b: con RLS_MODE=strict, sin contexto no se devuelve nada. Sin definir = observación.
  options: `-c jit=off${env.RLS_MODE === 'strict' ? ' -c app.rls_mode=strict' : ''}`,
}) as unknown as Pool;

pool.on('connect', () => {
  console.log('PostgreSQL connected');
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL error', err);
});

export async function query<T = Record<string, unknown>>(
  text: string,
  params?: unknown[]
): Promise<{ rows: T[]; rowCount: number | null }> {
  const start = Date.now();
  const result = await pool.query(text, params);
  const duration = Date.now() - start;
  if (env.NODE_ENV === 'development' && duration > 1000) {
    console.warn('Slow query detected', { text, duration });
  }
  return result as { rows: T[]; rowCount: number | null };
}

/**
 * `query` con contexto de sistema: para un módulo cuyas consultas cruzan organizaciones a propósito (la
 * familia madre y subcuentas, "¿este número ya está conectado en otro agente?"…). Cada consulta filtra por
 * sus propios ids.
 */
export function systemQuery(reason: string): typeof query {
  return (text, params) => withSystemContext(reason, () => query(text, params));
}

export async function getClient(): Promise<PoolClient> {
  return pool.connect();
}
