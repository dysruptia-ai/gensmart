'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from './InboxButton';
import TemplateBody from './TemplateBody';
import TemplateButtons from './TemplateButtons';
import type { SuggestedTemplateItem } from './whatsappTemplates';
import settingsStyles from './InboxSettings.module.css';
import styles from './WhatsAppTemplates.module.css';

/** Las sugeridas (mockup Main): "Usar esta" abre el editor; las que ya existen dicen "Ya la tienes". */
export default function SuggestedTemplateCards({
  suggested,
  canManage,
  onUse,
}: {
  suggested: SuggestedTemplateItem[];
  canManage: boolean;
  onUse: (s: SuggestedTemplateItem) => void;
}) {
  const { t } = useTranslation();
  return (
    <section className={styles.suggested} aria-labelledby="wat-suggested">
      <h3 id="wat-suggested" className={styles.subTitle}>
        {t('inbox.waTemplates.suggested.title')} <span className={settingsStyles.help}>{t('inbox.waTemplates.suggested.text')}</span>
      </h3>
      <ul className={styles.cards}>
        {suggested.map((s) => (
          <li key={s.key} className={styles.sugCard}>
            <span className={styles.sugHead}>
              <b>{s.title}</b>
              <span className={styles.sugMeta}>
                {t('inbox.templates.category.UTILITY')} · {s.language.toUpperCase()}
              </span>
            </span>
            <p className={styles.sugBody}>
              <TemplateBody text={s.body} />
            </p>
            <TemplateButtons buttons={s.buttons} />
            {s.exists ? (
              <span className={styles.have}>{t('inbox.waTemplates.suggested.have')}</span>
            ) : (
              canManage && (
                <InboxButton onClick={() => onUse(s)} aria-label={t('inbox.waTemplates.suggested.useAria', { name: s.title })}>
                  {t('inbox.waTemplates.suggested.use')}
                </InboxButton>
              )
            )}
          </li>
        ))}
      </ul>
      <p className={settingsStyles.help}>{t('inbox.waTemplates.suggested.note')}</p>
    </section>
  );
}
