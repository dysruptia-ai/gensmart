/**
 * web-85: agrega a los agentes de demo de socios que ya existían las páginas del sitio que les falten
 * (inicio y precios, en el idioma del socio) y encola su lectura. No borra nada: un agente que ya tiene
 * una de esas páginas la conserva. Es lo mismo que el botón "Actualizar conocimiento" del panel, para todos.
 *
 * Run:  npm run partners:demo-knowledge --workspace=apps/api -- --dry-run   (solo muestra)
 *       npm run partners:demo-knowledge --workspace=apps/api               (agrega y encola)
 * Necesita Redis (la cola de lectura de páginas) además de Postgres.
 */
import { pool, query } from '../config/database';
import { withSystemContext } from '../config/rls-context';
import { scrapingQueue } from '../config/queues';
import { addDemoKnowledge, missingDemoUrls } from '../services/partner-panel.service';

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const { rows } = await query<{ id: string; organization_id: string; language: 'es' | 'en' }>(
    `SELECT a.id, a.organization_id, p.language FROM agents a JOIN partners p ON p.id = a.partner_demo_of`
  );
  let added = 0;
  for (const a of rows) {
    const lang = a.language === 'en' ? 'en' : 'es';
    if (dryRun) {
      const existing = await query<{ source_url: string | null }>('SELECT source_url FROM knowledge_files WHERE agent_id = $1', [a.id]);
      const missing = missingDemoUrls(lang, existing.rows.map((r) => r.source_url));
      added += missing.length;
      if (missing.length) console.log(`[dry-run] agent=${a.id} agregaría: ${missing.join(', ')}`);
      continue;
    }
    const r = await addDemoKnowledge(a.id, a.organization_id, lang, (job) => scrapingQueue.add('scrape-url', job));
    added += r.added.length;
    if (r.added.length) console.log(`agent=${a.id} agregadas: ${r.added.join(', ')}`);
  }
  console.log(`Agentes de demo: ${rows.length} · páginas ${dryRun ? 'por agregar' : 'agregadas'}: ${added}`);
}

withSystemContext('script:partner-demo-knowledge', main)
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await scrapingQueue.close().catch(() => undefined);
    await pool.end();
    process.exit();
  });
