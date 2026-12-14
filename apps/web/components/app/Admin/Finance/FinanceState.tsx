'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import AppButton from '@/components/app/AppButton/AppButton';
import adminStyles from '../Admin.module.css';
import type { LoadState } from './useFinance';

/** Carga y error de una pestaña (el vacío lo decide cada una). */
export default function FinanceState<T>({ result, retry, children }: {
  result: LoadState<T>;
  retry: () => void;
  children: (data: T) => React.ReactNode;
}) {
  const { t } = useTranslation();
  if (result.state === 'loading') {
    return (
      <div className={adminStyles.center} aria-busy="true">
        <Spinner size="lg" />
      </div>
    );
  }
  if (result.state === 'error') {
    return (
      <div className={adminStyles.card} role="alert">
        <p className={adminStyles.muted}>{t('admin.common.loadError')}</p>
        <div>
          <AppButton size="sm" variant="secondary" onClick={retry}>
            {t('admin.common.retry')}
          </AppButton>
        </div>
      </div>
    );
  }
  return <>{children(result.data)}</>;
}
