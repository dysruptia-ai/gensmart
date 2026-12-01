'use client';

import React from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle, TriangleAlert, XCircle } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import TestChat from '../AgentEditor/TestChat';
import type { EditorAgent } from '../AgentEditor/editorFormat';
import s from './AgentWizard.module.css';

export interface TestStepProps {
  agent: EditorAgent;
  hasGoal: boolean;
  sourcesCount: number | null;
  channels: string[];
  /** Solo plantillas de tiendas. */
  store: { name: string; connected: boolean } | null;
  /** Variables de configuración obligatorias sin valor (bloquean, como al publicar). */
  missingConfig: string[];
}

type Kind = 'ok' | 'warn' | 'bad' | 'todo';
const ICON = { ok: CheckCircle2, warn: TriangleAlert, bad: XCircle, todo: Circle } as const;

/** Paso 6: el chat de prueba de web-50 con lo guardado del borrador y la lista de comprobación. */
export default function TestStep({ agent, hasGoal, sourcesCount, channels, store, missingConfig }: TestStepProps) {
  const { t } = useTranslation();
  const tt = (k: string, v?: Record<string, string | number>) => t(`agentWizard.test.${k}`, v);
  const editor = `/dashboard/agents/${agent.id}`;

  const items: { key: string; kind: Kind; text: string; link?: { href: string; label: string } }[] = [
    { key: 'name', kind: hasGoal ? 'ok' : 'warn', text: hasGoal ? tt('name') : tt('nameNoGoal') },
    {
      key: 'sources',
      kind: sourcesCount === null ? 'todo' : sourcesCount > 0 ? 'ok' : 'warn',
      text: sourcesCount !== null && sourcesCount === 0 ? tt('noSources') : tt('sources'),
    },
    { key: 'channels', kind: channels.length > 0 ? 'ok' : 'warn', text: channels.length > 0 ? tt('channels') : tt('noChannels') },
  ];
  if (store) {
    items.push(
      store.connected
        ? { key: 'store', kind: 'ok', text: tt('store', { store: store.name }) }
        : { key: 'store', kind: 'warn', text: tt('noStore', { store: store.name }), link: { href: `${editor}?tab=tools`, label: tt('openTools') } }
    );
  }
  if (missingConfig.length > 0) {
    items.push({
      key: 'config',
      kind: 'bad',
      text: tt('config', { count: missingConfig.length }),
      link: { href: `${editor}?tab=configuration`, label: tt('openConfig') },
    });
  }

  return (
    <>
      <div className={s.testBox}>
        <TestChat
          agentId={agent.id}
          systemPrompt={agent.systemPrompt}
          draft={{
            llmProvider: agent.llmProvider,
            llmModel: agent.llmModel,
            temperature: agent.temperature,
            maxTokens: agent.maxTokens,
            contextWindowMessages: agent.contextWindowMessages,
            variables: agent.variables,
          }}
          mode="docked"
        />
      </div>
      <section aria-labelledby="wz-check">
        <h3 id="wz-check" className={s.subHeading}>
          {tt('checklist')}
        </h3>
        <ul className={s.check}>
          {items.map((it) => {
            const Icon = ICON[it.kind];
            return (
              <li key={it.key} className={it.kind === 'todo' ? undefined : s[it.kind]}>
                <Icon size={16} aria-hidden="true" />
                <span>
                  {it.text}
                  {it.link && (
                    <Link className={s.checkLink} href={it.link.href}>
                      {it.link.label}
                    </Link>
                  )}
                  {it.key === 'config' && (
                    <ul className={s.keyList}>
                      {missingConfig.map((k) => (
                        <li key={k}>
                          <code>{k}</code>
                        </li>
                      ))}
                    </ul>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
