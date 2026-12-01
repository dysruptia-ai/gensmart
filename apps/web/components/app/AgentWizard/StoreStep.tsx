'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslation } from '@/hooks/useTranslation';
import Notice from '../Notice/Notice';
import ToolForm from '../AgentEditor/tools/ToolForm';
import type { McpProvider } from '../AgentEditor/tools/McpFields';
import type { AgentTool } from '../AgentEditor/tools/toolFormat';
import type { PlanKey } from '../AgentEditor/editorFormat';
import s from './AgentWizard.module.css';

export interface StoreStepProps {
  agentId: string;
  agentName: string;
  plan: PlanKey;
  storeName: string;
  providerId: string;
  /** null = cargando. */
  providers: McpProvider[] | null;
  tools: AgentTool[] | null;
  readOnly: boolean;
  notify: (text: string) => void;
  onToolSaved: (tool: AgentTool) => void;
  onSkip: () => void;
}

const noop = () => undefined;

/** La integración de la tienda ya guardada para este agente (la conecta el mismo flujo de Herramientas). */
export function storeToolOf(tools: readonly AgentTool[] | null, providerId: string): AgentTool | null {
  return tools?.find((x) => x.type === 'mcp' && x.config['providerId'] === providerId) ?? null;
}

export function storeConnected(tools: readonly AgentTool[] | null, providerId: string): boolean {
  const tool = storeToolOf(tools, providerId);
  return !!tool && tool.isEnabled && tool.config['oauth_status'] !== 'needs_reconnect';
}

/**
 * Paso «Conectar tu tienda» (solo plantillas de tiendas): el formulario de Herramientas con el proveedor de la
 * plantilla ya elegido (McpFields: OAuth de Dropi, Store ID de Tiendanube, token de Venndelo…).
 */
export default function StoreStep({ agentId, agentName, plan, storeName, providerId, providers, tools, readOnly, notify, onToolSaved, onSkip }: StoreStepProps) {
  const { t } = useTranslation();
  if (providers === null || tools === null) {
    return (
      <p className={s.count} role="status">
        {t('agentWizard.store.loading')}
      </p>
    );
  }
  const provider = providers.find((p) => p.id === providerId);
  if (!provider) {
    return (
      <Notice kind="info">
        {t('agentWizard.store.unavailable', { store: storeName })}{' '}
        <Link className={s.link} href={`/dashboard/agents/${agentId}?tab=tools`}>
          {t('agentWizard.test.openTools')}
        </Link>
      </Notice>
    );
  }
  const existing = storeToolOf(tools, providerId);
  return (
    <>
      {/* web-53b: la conexión de Tiendanube vuelve desde su propio servicio al editor del agente */}
      {providerId === 'tiendanube' && <Notice kind="info">{t('agentWizard.store.tiendanubeNote')}</Notice>}
      {existing && storeConnected(tools, providerId) && <Notice kind="success">{t('agentWizard.store.connected', { store: storeName })}</Notice>}
      <ToolForm
        // una sola instancia: al guardar, el secreto del webhook se sigue viendo
        key="store"
        agentId={agentId}
        plan={plan}
        tools={tools}
        editing={existing}
        agentName={agentName}
        readOnly={readOnly}
        orgFiles={null}
        providers={providers}
        focusTest={false}
        notify={notify}
        onDirtyChange={noop}
        onCancel={onSkip}
        onSaved={(tool) => onToolSaved(tool)}
        presetProvider={provider}
        cancelLabel={t('agentWizard.store.later')}
      />
    </>
  );
}
