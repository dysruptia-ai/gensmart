'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslation } from '@/hooks/useTranslation';
import { shortDate, statusView, type StatusInput } from './adminFormat';
import styles from './Admin.module.css';

/** Estado de una organización (la regla la decide la API). En una subcuenta, con enlace a la madre si `linkParent`. */
export default function StatusPill({ org, linkParent }: { org: StatusInput; linkParent?: boolean }) {
  const { t, language } = useTranslation();
  const view = statusView(org, (iso) => shortDate(iso, language));
  const pill = <span className={`${styles.pill} ${styles[`tone_${view.tone}`]}`}>{t(view.key, view.values)}</span>;
  if (linkParent && org.status === 'sub_account' && org.parent) {
    return (
      <Link href={`/admin/organizations/${org.parent.id}`} className={styles.rowLink}>
        {pill}
      </Link>
    );
  }
  return pill;
}
