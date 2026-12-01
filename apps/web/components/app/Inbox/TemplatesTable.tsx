'use client';

import React from 'react';
import { Trash2 } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from './InboxButton';
import TemplateStatusChip from './TemplateStatusChip';
import TemplateStatusNote from './TemplateStatusNote';
import { categoryKey, languageChip, templateLabel, type InboxTemplate } from './whatsappTemplates';
import settingsStyles from './InboxSettings.module.css';
import styles from './WhatsAppTemplates.module.css';

/** La tabla de plantillas (mockup Main). Bajo 768 px se esconde y se usa TemplatesMobileList. */
export default function TemplatesTable({
  rows,
  canManage,
  onView,
  onDelete,
}: {
  rows: InboxTemplate[];
  canManage: boolean;
  onView: (tpl: InboxTemplate) => void;
  onDelete: (tpl: InboxTemplate) => void;
}) {
  const { t } = useTranslation();
  return (
    <table className={`${settingsStyles.table} ${styles.table}`}>
      <thead>
        <tr>
          <th scope="col">{t('inbox.waTemplates.col.template')}</th>
          <th scope="col">{t('inbox.waTemplates.col.language')}</th>
          <th scope="col">{t('inbox.waTemplates.col.category')}</th>
          <th scope="col">{t('inbox.waTemplates.col.status')}</th>
          <th scope="col" className={settingsStyles.actionsCol}>
            <span className="gsSr">{t('inbox.waTemplates.col.actions')}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((tpl) => {
          const label = templateLabel(tpl);
          const cat = categoryKey(tpl.category);
          return (
            <tr key={tpl.id}>
              <td>
                <span className={settingsStyles.strong}>{label}</span>
                <code className={styles.code}>
                  {tpl.name}
                  {tpl.source === 'meta' && ` · ${t('inbox.waTemplates.createdInMeta')}`}
                </code>
              </td>
              <td>
                <span className={styles.chip} title={tpl.language}>
                  {languageChip(tpl.language)}
                </span>
              </td>
              <td>{cat ? t(cat) : '—'}</td>
              <td>
                <TemplateStatusChip status={tpl.status} />
                <TemplateStatusNote tpl={tpl} onView={() => onView(tpl)} />
              </td>
              <td className={settingsStyles.actionsCol}>
                <span className={settingsStyles.actions}>
                  <InboxButton variant="ghost" onClick={() => onView(tpl)} aria-label={t('inbox.waTemplates.viewAria', { name: label })}>
                    {t('inbox.waTemplates.view')}
                  </InboxButton>
                  {canManage && (
                    <InboxButton
                      variant="icon"
                      icon={Trash2}
                      onClick={() => onDelete(tpl)}
                      aria-label={t('inbox.waTemplates.deleteAria', { name: label })}
                      title={t('inbox.settings.delete')}
                    />
                  )}
                </span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
