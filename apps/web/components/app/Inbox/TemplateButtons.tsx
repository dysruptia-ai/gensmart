'use client';

import React from 'react';
import { Reply } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import styles from './WhatsAppTemplates.module.css';

/** web-104: los botones de respuesta rápida de una plantilla, como los ve el cliente debajo del mensaje. */
export default function TemplateButtons({ buttons }: { buttons: string[] | undefined }) {
  const { t } = useTranslation();
  const shown = (buttons ?? []).filter((b) => b.trim());
  if (!shown.length) return null;
  return (
    <ul className={styles.waButtons} aria-label={t('inbox.waTemplates.quickReplies')}>
      {shown.map((b, i) => (
        <li key={i}>
          <Reply size={13} aria-hidden="true" />
          {b}
        </li>
      ))}
    </ul>
  );
}
