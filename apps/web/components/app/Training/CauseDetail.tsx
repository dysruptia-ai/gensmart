'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Info, MessageSquare, RotateCcw, Send, Undo2, X } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import InboxDialog from '../Inbox/InboxDialog';
import Notice from '../Notice/Notice';
import TestChat from '../AgentEditor/TestChat';
import { getChannelMeta } from '../Inbox/channelMeta';
import CauseStatusChip from './CauseStatusChip';
import { effectChip, localeOf, ruleChanged } from './trainingFormat';
import type { CauseDetailResponse, TrainingPeriodKey } from './types';
import styles from './CauseDetail.module.css';

export interface CauseDetailProps {
  causeId: string;
  period: TrainingPeriodKey;
  agentId: string;
  agentName: string;
  /** La versión que se va a crear al publicar. */
  nextVersion: number;
  /** web-54b: el bloque de Entrenamiento se editó a mano (el diálogo lo avisa). */
  blockEdited: boolean;
  timeZone: string;
  canEdit: boolean;
  /** En el teléfono el detalle es una página: Atrás vuelve a la lista. */
  onBack?: () => void;
  /** Algo cambió (publicar, descartar): se recarga la pantalla. */
  onChanged: () => void;
}

type Message = { kind: 'success' | 'error'; text: string; configLink?: boolean } | null;

/** El detalle de una causa: qué pasa, ejemplos, la regla que falta y sus acciones. */
export default function CauseDetail({ causeId, period, agentId, agentName, nextVersion, blockEdited, timeZone, canEdit, onBack, onChanged }: CauseDetailProps) {
  const { t, language } = useTranslation();
  const locale = localeOf(language);
  const [detail, setDetail] = useState<CauseDetailResponse | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [rule, setRule] = useState('');
  const [busy, setBusy] = useState<'publish' | 'unpublish' | 'dismiss' | 'restore' | 'test' | null>(null);
  const [confirming, setConfirming] = useState<'publish' | 'unpublish' | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [testPrompt, setTestPrompt] = useState<string | null>(null);
  const testInputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let alive = true;
    api
      .get<CauseDetailResponse>(`/api/training/causes/${causeId}?period=${period}`)
      .then((d) => {
        if (!alive) return;
        setDetail(d);
        setRule(d.cause.ruleDraft);
        setLoadError(false);
      })
      .catch(() => alive && setLoadError(true));
    return () => {
      alive = false;
    };
  }, [causeId, period, attempt]);

  // En el teléfono, al abrir el detalle el foco va al título (es una página nueva)
  useEffect(() => {
    if (onBack && detail) headingRef.current?.focus();
  }, [onBack, detail]);

  useEffect(() => {
    if (testPrompt !== null) testInputRef.current?.focus();
  }, [testPrompt]);

  if (loadError) {
    return (
      <div className={styles.det}>
        {onBack && <BackButton onBack={onBack} />}
        <div className={styles.state} role="alert">
          <p>{t('training.detail.error')}</p>
          <InboxButton icon={RotateCcw} onClick={() => setAttempt((n) => n + 1)}>
            {t('training.states.retry')}
          </InboxButton>
        </div>
      </div>
    );
  }
  if (!detail) return <div className={`${styles.det} ${styles.loading}`} aria-busy="true" />;

  const c = detail.cause;
  const dismissed = c.status === 'dismissed';
  const changed = ruleChanged(rule, c.status === 'published' ? c.publishedRule : null);
  const canPublish = canEdit && !dismissed && rule.trim().length > 0 && changed;
  const dateFmt = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone });

  async function act(kind: 'publish' | 'unpublish' | 'dismiss' | 'restore') {
    setBusy(kind);
    setMessage(null);
    try {
      if (kind === 'publish') {
        const r = await api.post<{ version: number }>(`/api/training/causes/${causeId}/publish`, { ruleDraft: rule.trim() });
        setConfirming(null);
        setMessage({ kind: 'success', text: t('training.detail.published', { version: r.version }) });
      } else if (kind === 'unpublish') {
        const r = await api.post<{ version: number | null }>(`/api/training/causes/${causeId}/unpublish`);
        setConfirming(null);
        setMessage({
          kind: 'success',
          text: r.version ? t('training.detail.unpublished', { version: r.version }) : t('training.detail.unpublishedNoVersion'),
        });
      } else {
        await api.post(`/api/training/causes/${causeId}/${kind}`);
        setMessage({ kind: 'success', text: t(kind === 'dismiss' ? 'training.detail.dismissedToast' : 'training.detail.restoredToast') });
      }
      setAttempt((n) => n + 1);
      onChanged();
    } catch (err) {
      setConfirming(null);
      const code = err instanceof ApiError ? err.code : undefined;
      const config = code === 'config_variables_required_missing';
      const text = config
        ? t('training.detail.configMissing')
        : code === 'NOTHING_TO_PUBLISH'
          ? t('training.detail.nothingToPublish')
          : t('training.detail.actionError');
      setMessage({ kind: 'error', text, configLink: config });
    } finally {
      setBusy(null);
    }
  }

  async function openTest() {
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBusy('test');
    setMessage(null);
    try {
      const r = await api.post<{ systemPrompt: string }>(`/api/training/causes/${causeId}/preview-prompt`, { ruleDraft: rule.trim() || c.ruleDraft });
      setTestPrompt(r.systemPrompt);
    } catch {
      setMessage({ kind: 'error', text: t('training.testPanel.error') });
    } finally {
      setBusy(null);
    }
  }

  function closeTest() {
    setTestPrompt(null);
    returnFocusRef.current?.focus();
  }

  const effect = detail.effect;

  return (
    <article className={styles.det} aria-labelledby={`cause-${c.id}`}>
      {onBack && <BackButton onBack={onBack} />}
      <div className={styles.top}>
        <h2 id={`cause-${c.id}`} ref={headingRef} tabIndex={-1} className={styles.title}>
          {c.title}
        </h2>
        <CauseStatusChip status={c.status} version={c.publishedVersion} />
      </div>
      <div className={styles.main}>
        {c.pattern && (
          <>
            <h3 className={styles.h3}>{t('training.detail.pattern')}</h3>
            <p className={styles.pat}>{c.pattern}</p>
          </>
        )}

        <h3 className={styles.h3}>
          {detail.examples.length > 0
            ? t('training.detail.examples', { shown: detail.examples.length, count: detail.count })
            : t('training.detail.noExamples')}
        </h3>
        {detail.examples.length > 0 && (
          <ul className={styles.ex}>
            {detail.examples.map((e) => (
              <li key={e.conversationId}>
                <Link href={`/dashboard/conversations/${e.conversationId}`}>
                  <q>{e.summary || t('training.detail.noSummary')}</q>
                  <em>
                    {getChannelMeta(e.channel).label} · {dateFmt.format(new Date(e.at))}
                  </em>
                </Link>
              </li>
            ))}
          </ul>
        )}

        {effect && (
          <p className={styles.effect}>
            {effect.measuring ? t('training.detail.measuring') : t('training.detail.effect', { chip: effectChip(effect) ?? '' })}
          </p>
        )}

        <h3 className={styles.h3}>
          <label htmlFor={`rule-${c.id}`}>{t('training.detail.rule')}</label>
        </h3>
        <div className={styles.fix}>
          <textarea
            id={`rule-${c.id}`}
            className={styles.textarea}
            value={rule}
            onChange={(e) => setRule(e.target.value)}
            readOnly={!canEdit || dismissed}
            maxLength={1000}
            aria-describedby={`rule-hint-${c.id}`}
          />
          <p id={`rule-hint-${c.id}`} className={styles.hint}>
            <Info size={14} aria-hidden="true" />
            <span>
              {dismissed
                ? t('training.detail.dismissedNote')
                : !canEdit
                  ? t('training.detail.readOnly')
                  : c.status === 'published'
                    ? t('training.detail.hintPublished')
                    : t('training.detail.hint')}
            </span>
          </p>
          {message && (
            <Notice
              kind={message.kind}
              action={
                message.configLink ? (
                  <Link href={`/dashboard/agents/${agentId}?tab=configuration`} className={styles.noticeLink}>
                    {t('training.detail.configLink')}
                  </Link>
                ) : undefined
              }
            >
              {message.text}
            </Notice>
          )}
          <div className={styles.acts}>
            {canEdit && !dismissed && (
              <InboxButton variant="primary" icon={Send} disabled={!canPublish || busy !== null} onClick={() => setConfirming('publish')}>
                {t('training.detail.publish', { version: nextVersion })}
              </InboxButton>
            )}
            {!dismissed && (
              <InboxButton icon={MessageSquare} loading={busy === 'test'} disabled={busy !== null && busy !== 'test'} onClick={() => void openTest()}>
                {t('training.detail.test')}
              </InboxButton>
            )}
            {canEdit && c.status === 'published' && (
              <InboxButton icon={Undo2} disabled={busy !== null} onClick={() => setConfirming('unpublish')}>
                {t('training.detail.unpublish')}
              </InboxButton>
            )}
            {canEdit && c.status === 'open' && (
              <InboxButton icon={X} loading={busy === 'dismiss'} disabled={busy !== null && busy !== 'dismiss'} onClick={() => void act('dismiss')}>
                {t('training.detail.dismiss')}
              </InboxButton>
            )}
            {canEdit && dismissed && (
              <InboxButton icon={Undo2} loading={busy === 'restore'} disabled={busy !== null && busy !== 'restore'} onClick={() => void act('restore')}>
                {t('training.detail.restore')}
              </InboxButton>
            )}
          </div>
        </div>
      </div>

      {confirming && (
        <InboxDialog
          title={confirming === 'publish' ? t('training.detail.publish', { version: nextVersion }) : t('training.publishDialog.removeTitle')}
          describedBy="training-publish-text"
          onClose={() => busy !== confirming && setConfirming(null)}
          footer={
            <>
              <InboxButton onClick={() => setConfirming(null)} disabled={busy === confirming} data-autofocus>
                {t('training.publishDialog.cancel')}
              </InboxButton>
              <InboxButton
                variant={confirming === 'publish' ? 'primary' : 'danger'}
                loading={busy === confirming}
                onClick={() => void act(confirming)}
              >
                {confirming === 'publish' ? t('training.publishDialog.confirm') : t('training.publishDialog.removeConfirm')}
              </InboxButton>
            </>
          }
        >
          <div id="training-publish-text" className={styles.dialogText}>
            <p>
              {confirming === 'publish'
                ? t('training.publishDialog.text', { agent: agentName, version: nextVersion })
                : t('training.publishDialog.removeText', { agent: agentName, version: nextVersion })}
            </p>
            {blockEdited && <p>{t(confirming === 'publish' ? 'training.publishDialog.edited' : 'training.publishDialog.editedRemove')}</p>}
          </div>
        </InboxDialog>
      )}

      {testPrompt !== null && (
        <>
          <aside
            className={styles.sheet}
            role="dialog"
            aria-modal="true"
            aria-label={t('training.detail.test')}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                closeTest();
              }
            }}
          >
            <p className={styles.sheetNote}>{t('training.testPanel.note')}</p>
            <div className={styles.sheetChat}>
              <TestChat agentId={agentId} systemPrompt={testPrompt} draft={{}} mode="sheet" onClose={closeTest} inputRef={testInputRef} />
            </div>
          </aside>
          <div className={styles.scrim} onClick={closeTest} aria-hidden="true" />
        </>
      )}
    </article>
  );
}

function BackButton({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" className={styles.back} onClick={onBack}>
      <ArrowLeft size={15} aria-hidden="true" />
      {t('training.detail.back')}
    </button>
  );
}
