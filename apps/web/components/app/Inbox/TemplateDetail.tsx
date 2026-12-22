'use client';

import React, { useRef } from 'react';
import { CircleAlert, Pencil, Trash2, TriangleAlert } from 'lucide-react';
import { formatOrgTime } from '@/lib/org-time';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from './InboxButton';
import InboxDialog from './InboxDialog';
import TemplateBody from './TemplateBody';
import TemplateButtons from './TemplateButtons';
import TemplateStatusChip from './TemplateStatusChip';
import { languageName, rejectionKey, templateLabel, type InboxTemplate } from './whatsappTemplates';
import styles from './WhatsAppTemplates.module.css';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** "28 nov., 4:12 p. m." en la zona de la organización. */
export function reviewedAt(iso: string, language: string, t: Translate, timeZone?: string): string {
  const date = new Date(iso);
  const day = new Intl.DateTimeFormat(language === 'es' ? 'es-CO' : 'en-US', { day: 'numeric', month: 'short', ...(timeZone ? { timeZone } : {}) }).format(date);
  const time = formatOrgTime(date, timeZone, language, {
    zoneLabel: (zone) => (zone === 'UTC' ? t('inbox.when.zoneUtc') : t('inbox.when.zone', { zone })),
  });
  return `${day}, ${time}`;
}

export interface TemplateDetailProps {
  template: InboxTemplate;
  canManage: boolean;
  timeZone?: string;
  onClose: () => void;
  onFix: (template: InboxTemplate) => void;
  onDelete: (template: InboxTemplate) => void;
}

/** El detalle de una plantilla (web-48c, mockup Rechazada). */
export default function TemplateDetail({ template: tpl, canManage, timeZone, onClose, onFix, onDelete }: TemplateDetailProps) {
  const { t, language } = useTranslation();
  const closeRef = useRef<HTMLButtonElement>(null);
  const rejected = tpl.status === 'REJECTED';
  const category =
    tpl.category === 'UTILITY' || tpl.category === 'MARKETING' || tpl.category === 'AUTHENTICATION' ? t(`inbox.templates.category.${tpl.category}`) : '—';
  return (
    <InboxDialog
      title={templateLabel(tpl)}
      onClose={onClose}
      wide
      fullOnMobile
      initialFocusRef={closeRef}
      footer={
        <>
          {canManage && (
            <InboxButton variant="ghost" icon={Trash2} onClick={() => onDelete(tpl)} className={styles.footLeft}>
              {t('inbox.waTemplates.detail.delete')}
            </InboxButton>
          )}
          <InboxButton ref={closeRef} onClick={onClose}>
            {t('inbox.waTemplates.detail.close')}
          </InboxButton>
          {canManage && rejected && (
            <InboxButton variant="primary" icon={Pencil} onClick={() => onFix(tpl)}>
              {t('inbox.waTemplates.detail.fix')}
            </InboxButton>
          )}
        </>
      }
    >
      <div className={styles.detail}>
        <TemplateStatusChip status={tpl.status} />
        {rejected && (
          <div className={styles.rejectBox} role="note">
            <CircleAlert size={16} aria-hidden="true" />
            <div>
              <p>
                <b>{t('inbox.waTemplates.detail.rejectedLead')}</b> {t(rejectionKey(tpl.rejectedReason))}
              </p>
              {tpl.rejectionInfo?.recommendation && (
                <p className={styles.recommendation}>
                  {t('inbox.waTemplates.detail.recommendation')} <span lang="en">{tpl.rejectionInfo.recommendation}</span>
                </p>
              )}
            </div>
          </div>
        )}
        {tpl.status === 'APPROVED' && !tpl.supported && (
          <p className={styles.unsupported}>
            <TriangleAlert size={14} aria-hidden="true" />
            {t(`inbox.waTemplates.unsupportedShort.${tpl.unsupportedReason ?? 'other'}`)}
          </p>
        )}
        <dl className={styles.facts}>
          <div>
            <dt>{t('inbox.waTemplates.detail.language')}</dt>
            <dd>{languageName(tpl.language, language)}</dd>
          </div>
          <div>
            <dt>{t('inbox.waTemplates.detail.category')}</dt>
            <dd>{category}</dd>
          </div>
          <div>
            <dt>{t('inbox.waTemplates.detail.createdBy')}</dt>
            <dd>{tpl.source === 'meta' ? t('inbox.waTemplates.detail.inMeta') : tpl.createdByName || '—'}</dd>
          </div>
          {tpl.updatedAt && (
            <div>
              <dt>{t('inbox.waTemplates.detail.reviewed')}</dt>
              <dd>{reviewedAt(tpl.updatedAt, language, t, timeZone)}</dd>
            </div>
          )}
        </dl>
        <div className={styles.bodyBox}>
          <span className={styles.previewLabel}>{t('inbox.waTemplates.detail.body')}</span>
          <p className={styles.bodyText}>
            <TemplateBody text={tpl.bodyText} />
          </p>
          <TemplateButtons buttons={tpl.quickReplies} />
          <code className={styles.mono}>{tpl.name}</code>
        </div>
      </div>
    </InboxDialog>
  );
}

