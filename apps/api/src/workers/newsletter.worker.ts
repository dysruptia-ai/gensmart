/**
 * Newsletter Worker (web-63): cola 'newsletter-sending', un trabajo por campaña, de a uno.
 * El envío y la protección contra duplicados viven en `newsletter-campaigns.service.ts`.
 */
import { Worker, Job } from 'bullmq';
import { createBullConnection, newsletterQueue } from '../config/queues';
import { systemScoped, withSystemContext } from '../config/rls-context';
import { env } from '../config/env';
import { sendEmail } from '../config/email';
import { processCampaign, sendingCampaignIds } from '../services/newsletter-campaigns.service';
import { newsletterFrom } from '../services/newsletter-mail';

interface NewsletterJobData {
  campaignId: string;
}

let worker: Worker<NewsletterJobData> | null = null;

/** Encola una campaña (un trabajo vivo por campaña). */
export async function enqueueCampaign(campaignId: string): Promise<void> {
  await newsletterQueue.add('send', { campaignId }, { jobId: `newsletter-${campaignId}` });
}

export function startNewsletterWorker(): void {
  worker = new Worker<NewsletterJobData>(
    'newsletter-sending',
    // La lista de correo es de la plataforma, no de una organización
    systemScoped('newsletter', async (job: Job<NewsletterJobData>) => {
      const result = await processCampaign(job.data.campaignId, {
        send: (msg) =>
          sendEmail({
            ...msg,
            from: newsletterFrom(),
            replyTo: env.NEWSLETTER_REPLY_TO || undefined,
          }),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        ratePerSecond: env.NEWSLETTER_RATE_PER_SECOND,
        secret: env.ENCRYPTION_KEY,
        apiUrl: env.API_URL,
        mailto: env.NEWSLETTER_UNSUBSCRIBE_MAILTO,
      });
      console.log(`[newsletter-worker] Campaign ${job.data.campaignId}: ${result.sent} sent, ${result.failed} failed, ${result.skipped} skipped`);
    }),
    { connection: createBullConnection(), concurrency: 1 }
  );
  worker.on('failed', (job, err) => {
    console.error(`[newsletter-worker] Job ${job?.id ?? '?'} failed:`, err.message);
  });

  // Campañas que quedaron enviándose (reinicio de la API o de Redis): se retoman sin reenviar
  void withSystemContext('newsletter', () => sendingCampaignIds())
    .then((ids) => Promise.all(ids.map((id) => enqueueCampaign(id))))
    .catch((err) => console.error('[newsletter-worker] Resume failed:', (err as Error).message));
  console.log('[newsletter-worker] Started');
}
