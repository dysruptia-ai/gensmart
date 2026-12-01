'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { BookOpen, Globe, RotateCcw } from 'lucide-react';
import { PLAN_LIMITS } from '@gensmart/shared';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../../Inbox/InboxButton';
import { useNow } from '../../Inbox/useInboxEnv';
import { useOrgInfo } from '../../useOrgInfo';
import { planQuota } from '../../Agents/agentsFormat';
import AddPageDialog from '../../Knowledge/AddPageDialog';
import KnowledgeDeleteDialog from '../../Knowledge/KnowledgeDeleteDialog';
import KnowledgeTable from '../../Knowledge/KnowledgeTable';
import KnowledgeUploadZone from '../../Knowledge/KnowledgeUploadZone';
import { useKnowledgeSources } from '../../Knowledge/useKnowledgeSources';
import type { PlanKey } from '../editorFormat';
import ks from '../../Knowledge/KnowledgeScreen.module.css';
import f from '../editorForm.module.css';

export interface KnowledgeManagerProps {
  agentId: string;
  agentName: string;
  plan: PlanKey;
  readOnly: boolean;
  notify: (text: string) => void;
}

/**
 * Base de conocimiento de un agente dentro del editor (web-51c, como el panel de producción): subir varios
 * archivos, agregar páginas, ver estado y fragmentos, volver a procesar y borrar. Usa la misma lógica que la
 * pantalla Conocimiento. No es una herramienta: el agente usa sus fuentes listas siempre.
 */
export default function KnowledgeManager({ agentId, agentName, plan, readOnly, notify }: KnowledgeManagerProps) {
  const { t } = useTranslation();
  const { isSuspended } = useAuth();
  const org = useOrgInfo();
  const now = useNow(60000);
  const [pageOpen, setPageOpen] = useState(false);
  const { data, error, load, uploading, uploadFiles, reprocess, deleteTarget, setDeleteTarget, deleting, confirmDelete } = useKnowledgeSources(
    `?agentId=${encodeURIComponent(agentId)}`,
    notify
  );

  const canEdit = !readOnly && !isSuspended;
  const quota = planQuota(data?.usage.files ?? 0, PLAN_LIMITS[plan].knowledgeFiles);
  const disabled = !canEdit || quota.full || uploading || !data;
  const reason = isSuspended
    ? t('knowledge.upload.suspended')
    : !canEdit
      ? t('knowledge.upload.adminOnly')
      : quota.full
        ? t('knowledge.limitReached')
        : null;

  return (
    <div className={ks.manager}>
      <p className={f.help}>{t('agentEditor.tools.knowledge.always')}</p>
      <KnowledgeUploadZone
        disabled={disabled}
        uploading={uploading}
        reason={reason}
        showUpgrade={quota.full && canEdit}
        onFiles={(files) => void uploadFiles(agentId, files)}
        side={
          <>
            {data && (
              <span className={ks.quota}>
                {quota.limit === null
                  ? t('knowledge.quota.unlimited', { count: quota.used })
                  : t('knowledge.quota.used', { used: quota.used, limit: quota.limit })}
              </span>
            )}
            <InboxButton icon={Globe} disabled={disabled} onClick={() => setPageOpen(true)}>
              {t('knowledge.page.open')}
            </InboxButton>
          </>
        }
      />

      {error ? (
        <div className={ks.stateBox} role="alert">
          <p>{t('knowledge.error')}</p>
          <InboxButton icon={RotateCcw} onClick={() => void load()}>
            {t('knowledge.retry')}
          </InboxButton>
        </div>
      ) : !data ? (
        <div className={ks.skeleton} aria-busy="true" aria-label={t('knowledge.loading')}>
          {[0, 1, 2].map((i) => (
            <span key={i} className={ks.skRow} />
          ))}
        </div>
      ) : data.sources.length === 0 ? (
        <div className={ks.stateBox}>
          <BookOpen size={22} aria-hidden="true" />
          <p>{readOnly ? t('agentEditor.tools.knowledge.emptyMember') : t('agentEditor.tools.knowledge.empty')}</p>
        </div>
      ) : (
        <KnowledgeTable
          sources={data.sources}
          canEdit={canEdit}
          timeZone={org?.timeZone}
          now={now}
          showAgent={false}
          onReprocess={(s) => void reprocess(s)}
          onDelete={setDeleteTarget}
        />
      )}

      <Link className={f.link} href="/dashboard/knowledge">
        {t('agentEditor.tools.knowledge.openAll')}
      </Link>

      {pageOpen && (
        <AddPageDialog
          agentId={agentId}
          agentName={agentName}
          onClose={() => setPageOpen(false)}
          onAdded={() => {
            setPageOpen(false);
            notify(t('knowledge.page.added'));
            void load();
          }}
        />
      )}
      {deleteTarget && (
        <KnowledgeDeleteDialog source={deleteTarget} deleting={deleting} onCancel={() => setDeleteTarget(null)} onConfirm={() => void confirmDelete()} />
      )}
    </div>
  );
}
