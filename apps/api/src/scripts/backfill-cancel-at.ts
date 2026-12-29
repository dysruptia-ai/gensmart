/**
 * web-77: rellena `organizations.cancel_at` de las cuentas que ya existían, consultando Stripe.
 * La base no guardaba si una suscripción tenía la cancelación programada, por eso la migración
 * 100 no rellena nada y este script se corre a mano (Genner), una vez, después de migrar.
 *
 * Solo lee Stripe (`subscriptions.retrieve`); no cambia nada en Stripe.
 * Imprime conteos y el id de cada organización que cambia; nunca claves.
 *
 * Run:  npm run backfill:cancel-at --workspace=apps/api -- --dry-run   (solo muestra)
 *       npm run backfill:cancel-at --workspace=apps/api               (escribe)
 */
import { pool, query } from '../config/database';
import { withSystemContext } from '../config/rls-context';
import { stripe } from '../config/stripe';
import { subscriptionCancelAt } from '../services/billing-checkout';

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const { rows } = await query<{ id: string; stripe_subscription_id: string; cancel_at: string | null }>(
    `SELECT id, stripe_subscription_id, cancel_at FROM organizations
      WHERE stripe_subscription_id IS NOT NULL AND subscription_status IN ('active', 'trialing')`
  );
  let changed = 0;
  let failed = 0;
  for (const r of rows) {
    try {
      const sub = await stripe.subscriptions.retrieve(r.stripe_subscription_id);
      const cancelAt = subscriptionCancelAt(sub);
      const next = cancelAt?.toISOString() ?? null;
      const prev = r.cancel_at ? new Date(r.cancel_at).toISOString() : null;
      if (next === prev) continue;
      changed++;
      console.log(`${dryRun ? '[dry-run] ' : ''}org=${r.id} cancel_at: ${prev ?? '—'} → ${next ?? '—'}`);
      if (!dryRun) await query('UPDATE organizations SET cancel_at = $1 WHERE id = $2', [next, r.id]);
    } catch (err) {
      failed++;
      console.error(`org=${r.id}: no se pudo leer la suscripción (${(err as Error).message})`);
    }
  }
  console.log(`Revisadas: ${rows.length} · con cambio: ${changed} · con error: ${failed}${dryRun ? ' (sin escribir)' : ''}`);
}

withSystemContext('script:backfill-cancel-at', main)
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => { void pool.end(); });
