import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import { orgContext } from '../middleware/orgContext';
import { requireActiveSubscription } from '../middleware/suspension';
import { query } from '../config/database';

/**
 * Conocimiento (web-49): las fuentes de todos los agentes de la organización, para la pantalla
 * Conocimiento. Subir, agregar página, volver a procesar y borrar siguen en /api/agents/:id/knowledge.
 * Mismos permisos que esas rutas: cualquier miembro autenticado de la organización.
 */
const router = Router();

router.use(requireAuth, orgContext, requireActiveSubscription());

export const KNOWLEDGE_STATUSES = ['processing', 'ready', 'error'] as const;
/** Los tipos que aceptan hoy la subida (pdf, docx, txt, md) y las páginas (web). */
export const KNOWLEDGE_TYPES = ['pdf', 'docx', 'txt', 'md', 'web'] as const;

const listQuerySchema = z.object({
  agentId: z.string().uuid().optional(),
  status: z.enum(KNOWLEDGE_STATUSES).optional(),
  type: z.enum(KNOWLEDGE_TYPES).optional(),
});

interface SourceRow {
  id: string;
  agent_id: string;
  agent_name: string;
  filename: string;
  file_type: string;
  source_url: string | null;
  file_size: number | null;
  status: string;
  error_message: string | null;
  chunk_count: number | null;
  created_at: Date;
}

// GET /api/knowledge?agentId=&status=&type=
router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const filters = listQuerySchema.parse({
      agentId: typeof req.query['agentId'] === 'string' && req.query['agentId'] !== '' ? req.query['agentId'] : undefined,
      status: typeof req.query['status'] === 'string' && req.query['status'] !== '' ? req.query['status'] : undefined,
      type: typeof req.query['type'] === 'string' && req.query['type'] !== '' ? req.query['type'] : undefined,
    });
    const orgId = req.org!.id;

    const params: unknown[] = [orgId];
    const conditions = ['a.organization_id = $1', "kf.status <> 'deleted'"];
    if (filters.agentId) {
      params.push(filters.agentId);
      conditions.push(`kf.agent_id = $${params.length}`);
    }
    if (filters.status) {
      params.push(filters.status);
      conditions.push(`kf.status = $${params.length}`);
    }
    if (filters.type) {
      params.push(filters.type);
      conditions.push(`kf.file_type = $${params.length}`);
    }

    const [list, usage] = await Promise.all([
      query<SourceRow>(
        `SELECT kf.id, kf.agent_id, a.name AS agent_name, kf.filename, kf.file_type, kf.source_url, kf.file_size,
                kf.status, kf.error_message, kf.chunk_count, kf.created_at
         FROM knowledge_files kf JOIN agents a ON a.id = kf.agent_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY kf.created_at DESC, kf.id`,
        params
      ),
      // El límite del plan (checkKnowledgeLimit) cuenta los archivos de toda la organización. web-65: los del
      // agente de demo de un socio van aparte (su propio límite): con `agentId` del demo, solo los suyos.
      query<{ count: string }>(
        `WITH demo AS (SELECT partner_demo_of FROM agents WHERE id = $2::uuid AND organization_id = $1)
         SELECT COUNT(*) AS count FROM knowledge_files kf JOIN agents a ON a.id = kf.agent_id
         WHERE a.organization_id = $1 AND kf.status <> 'deleted'
           AND CASE WHEN (SELECT partner_demo_of FROM demo) IS NOT NULL THEN kf.agent_id = $2::uuid
                    ELSE a.partner_demo_of IS NULL END`,
        [orgId, filters.agentId ?? null]
      ),
    ]);

    const sources = list.rows.map((r) => ({
      id: r.id,
      agentId: r.agent_id,
      agentName: r.agent_name,
      name: r.filename,
      type: r.file_type,
      sourceUrl: r.source_url,
      size: r.file_size,
      chunks: r.chunk_count ?? 0,
      status: r.status,
      errorMessage: r.error_message,
      createdAt: r.created_at,
    }));

    res.json({
      sources,
      totals: {
        sources: sources.length,
        readyChunks: sources.reduce((sum, s) => sum + (s.status === 'ready' ? s.chunks : 0), 0),
      },
      usage: { files: parseInt(usage.rows[0]?.count ?? '0', 10) },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
