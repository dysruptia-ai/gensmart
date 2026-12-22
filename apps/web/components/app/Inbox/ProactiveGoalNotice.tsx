'use client';

import React from 'react';
import { RotateCcw } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxNotice from './InboxNotice';
import type { ProactiveGoalKind } from './types';

/** web-102b: ocupa el lugar del aviso de seguimiento programado cuando se canceló porque ya agendó o compró. */
export default function ProactiveGoalNotice({ kind }: { kind: ProactiveGoalKind }) {
  const { t } = useTranslation();
  return (
    <InboxNotice tone="info" icon={RotateCcw} slim>
      {t(`inbox.proactive.goal.${kind}`)}
    </InboxNotice>
  );
}
