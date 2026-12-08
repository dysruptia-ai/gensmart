'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { UPLOAD_ACCEPT, UPLOAD_MAX_BYTES, anyProcessing, type KnowledgeList, type KnowledgeSource } from './knowledgeFormat';

/** Mientras haya fuentes procesando, la lista se vuelve a pedir cada tanto (no hay evento de socket). */
const POLL_MS = 4000;

/**
 * Las fuentes de Conocimiento y sus acciones (web-49; web-51c las comparte con el gestor del editor): cargar
 * `/api/knowledge` con la consulta dada, refrescar mientras se procesa, subir varios archivos, volver a
 * procesar y borrar.
 */
export function useKnowledgeSources(apiQuery: string, notify: (text: string) => void, enabled = true) {
  const { t } = useTranslation();
  const [data, setData] = useState<KnowledgeList | null>(null);
  const [error, setError] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeSource | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.get<KnowledgeList>(`/api/knowledge${apiQuery}`));
      setError(false);
    } catch {
      setError(true);
    }
  }, [apiQuery]);

  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  const processing = data ? anyProcessing(data.sources) : false;
  useEffect(() => {
    if (!processing) return;
    const id = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(id);
  }, [processing, load]);

  async function uploadFiles(agentId: string, files: File[]) {
    if (files.length === 0) return;
    setUploading(true);
    let added = 0;
    try {
      for (const file of files) {
        const ext = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
        if (!UPLOAD_ACCEPT.split(',').includes(ext)) {
          notify(t('knowledge.upload.badType', { name: file.name }));
          continue;
        }
        if (file.size > UPLOAD_MAX_BYTES) {
          notify(t('knowledge.upload.tooBig', { name: file.name }));
          continue;
        }
        const form = new FormData();
        form.append('file', file);
        try {
          await api.upload(`/api/agents/${agentId}/knowledge`, form);
          added += 1;
        } catch (err) {
          const code = err instanceof ApiError ? err.code : undefined;
          notify(code === 'PLAN_LIMIT_REACHED' ? t('knowledge.limitReached') : t('knowledge.upload.error', { name: file.name }));
          if (code === 'PLAN_LIMIT_REACHED') break;
        }
      }
      if (added > 0) notify(t('knowledge.upload.done', { count: added }));
      await load();
    } finally {
      setUploading(false);
    }
  }

  async function reprocess(source: KnowledgeSource) {
    try {
      await api.post(`/api/agents/${source.agentId}/knowledge/${source.id}/reprocess`, {});
      notify(t('knowledge.reprocessing'));
      await load();
    } catch {
      notify(t('knowledge.actionError'));
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/api/agents/${deleteTarget.agentId}/knowledge/${deleteTarget.id}`);
      notify(t('knowledge.deleted'));
      setDeleteTarget(null);
      await load();
    } catch {
      notify(t('knowledge.actionError'));
    } finally {
      setDeleting(false);
    }
  }

  return { data, error, load, uploading, uploadFiles, reprocess, deleteTarget, setDeleteTarget, deleting, confirmDelete };
}
