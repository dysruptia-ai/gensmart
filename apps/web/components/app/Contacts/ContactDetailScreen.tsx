'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Inbox, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { useAuth } from '@/contexts/AuthContext';
import { useWebSocket } from '@/hooks/useWebSocket';
import { useTabTitle } from '@/lib/tab-title';
import PageHeader from '../PageHeader/PageHeader';
import InboxButton from '../Inbox/InboxButton';
import InboxDialog from '../Inbox/InboxDialog';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import { relativeTime } from '../Inbox/inboxFormat';
import { getChannelMeta } from '../Inbox/channelMeta';
import { useOrgInfo } from '../useOrgInfo';
import ContactAvatar from './ContactAvatar';
import StageSwitch from './StageSwitch';
import ContactSummaryCard from './ContactSummaryCard';
import ContactNotesCard from './ContactNotesCard';
import ContactConversationsCard from './ContactConversationsCard';
import ContactVariablesCard from './ContactVariablesCard';
import ContactActivity from './ContactActivity';
import ContactEditDialog, { type ContactEditValues } from './ContactEditDialog';
import ScorePill from './ScorePill';
import ScheduleAppointmentButton from '../Agenda/ScheduleAppointmentButton';
import type { Contact, ContactConversation, FunnelStage, TimelineEvent } from './types';
import styles from './ContactDetailScreen.module.css';

type LoadState = 'loading' | 'ready' | 'notFound' | 'error';

/** La conversación más reciente (por último mensaje), para "Abrir en la Bandeja". */
function latestConversation(list: ContactConversation[]): ContactConversation | null {
  let best: ContactConversation | null = null;
  for (const c of list) {
    const at = new Date(c.last_message_at ?? c.created_at).getTime();
    if (!best || at > new Date(best.last_message_at ?? best.created_at).getTime()) best = c;
  }
  return best;
}

/**
 * Ficha del contacto (web-55): todo lo de producción (editar, borrar con confirmación, etapa, etiquetas,
 * resumen de IA y volver a analizar, notas, conversaciones, datos capturados, actividad y tiempo real con
 * `variables:update` y `contact:scored`) más "Abrir en la Bandeja", el último cambio de etapa y la actividad
 * ampliada.
 */
export default function ContactDetailScreen() {
  const params = useParams();
  const id = String(params['id'] ?? '');
  const router = useRouter();
  const { t, language } = useTranslation();
  const { user } = useAuth();
  // web-59: borrar el contacto es solo de owner y admin (DELETE /api/contacts/:id).
  const canManage = user?.role === 'owner' || user?.role === 'admin';
  const { on, off } = useWebSocket();
  const org = useOrgInfo();

  const [state, setState] = useState<LoadState>('loading');
  const [contact, setContact] = useState<Contact | null>(null);
  const [conversations, setConversations] = useState<ContactConversation[]>([]);
  const [timeline, setTimeline] = useState<TimelineEvent[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [stageBusy, setStageBusy] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);
  // Después de borrar no se vuelve a pedir nada (evita el 404 de un refresco en tiempo real)
  const goneRef = useRef(false);

  const say = useCallback((text: string) => setToast({ id: Date.now(), text }), []);

  const nameOf = (c: Contact) => c.name || c.phone || c.email || t('contactsList.noName');
  useTabTitle(contact ? nameOf(contact) : null);

  // Carga: primero el contacto; si no existe (o es de otra organización: 404), no se pide nada más
  useEffect(() => {
    let alive = true;
    goneRef.current = false;
    setState('loading');
    (async () => {
      try {
        const res = await api.get<{ contact: Contact }>(`/api/contacts/${id}`);
        if (!alive) return;
        setContact(res.contact);
        const [convs, tl] = await Promise.all([
          api.get<{ conversations: ContactConversation[] }>(`/api/contacts/${id}/conversations`),
          api.get<{ events: TimelineEvent[] }>(`/api/contacts/${id}/timeline`),
        ]);
        if (!alive) return;
        setConversations(convs.conversations);
        setTimeline(tl.events);
        setState('ready');
      } catch (err) {
        if (!alive) return;
        // 400: el id no es un UUID; 404: no existe o es de otra organización
        setState(err instanceof ApiError && (err.status === 404 || err.status === 400) ? 'notFound' : 'error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, attempt]);

  const refreshLive = useCallback(async () => {
    if (goneRef.current) return;
    try {
      const [c, tl] = await Promise.all([
        api.get<{ contact: Contact }>(`/api/contacts/${id}`),
        api.get<{ events: TimelineEvent[] }>(`/api/contacts/${id}/timeline`),
      ]);
      if (goneRef.current) return;
      setContact(c.contact);
      setTimeline(tl.events);
    } catch {
      // un refresco en tiempo real que falla no tapa la pantalla
    }
  }, [id]);

  // Tiempo real, como producción: variables capturadas y puntaje nuevo de este contacto
  useEffect(() => {
    if (state !== 'ready') return;
    const handler = (data: { contactId?: string | null }) => {
      if (data.contactId === id) void refreshLive();
    };
    on('variables:update', handler);
    on('contact:scored', handler);
    return () => {
      off('variables:update', handler);
      off('contact:scored', handler);
    };
  }, [id, on, off, refreshLive, state]);

  async function saveEdit(changes: Partial<ContactEditValues>): Promise<boolean> {
    try {
      const res = await api.put<{ contact: Contact }>(`/api/contacts/${id}`, changes);
      setContact((prev) => (prev ? { ...prev, ...res.contact, agent_name: prev.agent_name } : res.contact));
      say(t('contactDetail.edit.saved'));
      return true;
    } catch {
      say(t('contactDetail.edit.failed'));
      return false;
    }
  }

  async function changeStage(stage: FunnelStage) {
    if (!contact || stageBusy) return;
    const before = contact;
    setStageBusy(true);
    // Se marca de una vez; si falla, vuelve
    setContact({ ...contact, funnel_stage: stage });
    try {
      const res = await api.put<{ contact: Contact }>(`/api/contacts/${id}/stage`, { stage });
      setContact((prev) => (prev ? { ...prev, ...res.contact, agent_name: prev.agent_name } : res.contact));
      say(t('contactDetail.stage.saved', { stage: t(`contacts.stages.${stage}`) }));
      void refreshLive();
    } catch {
      setContact(before);
      say(t('contactDetail.stage.failed'));
    } finally {
      setStageBusy(false);
    }
  }

  async function saveNotes(notes: string): Promise<boolean> {
    try {
      const res = await api.put<{ contact: Contact }>(`/api/contacts/${id}`, { notes });
      setContact((prev) => (prev ? { ...prev, ...res.contact, agent_name: prev.agent_name } : res.contact));
      say(t('contactDetail.notes.saved'));
      return true;
    } catch {
      say(t('contactDetail.notes.failed'));
      return false;
    }
  }

  async function reanalyze(): Promise<boolean> {
    try {
      await api.post(`/api/contacts/${id}/analyze`);
      say(t('contactDetail.summary.queuedToast'));
      return true;
    } catch (err) {
      say(err instanceof ApiError && err.code === 'NO_CONVERSATION' ? t('contactDetail.summary.noConversation') : t('contactDetail.summary.failed'));
      return false;
    }
  }

  async function remove() {
    setDeleting(true);
    goneRef.current = true;
    try {
      await api.delete(`/api/contacts/${id}`);
      router.push('/dashboard/contacts');
    } catch {
      goneRef.current = false;
      setDeleting(false);
      setConfirmDelete(false);
      say(t('contactDetail.delete.failed'));
    }
  }

  const back = (
    <nav className={styles.crumbs} aria-label={t('contactDetail.breadcrumb')}>
      <Link href="/dashboard/contacts">{t('shell.items.contacts.name')}</Link>
      <span aria-hidden="true">/</span>
      <span aria-current="page">{contact ? nameOf(contact) : '…'}</span>
    </nav>
  );

  if (state === 'notFound') {
    return (
      <>
        <PageHeader title={t('shell.items.contacts.name')} />
        <div className={styles.content}>
          <div className={styles.state} role="alert">
            <h2 className={styles.stateTitle}>{t('contactDetail.notFound.title')}</h2>
            <p>{t('contactDetail.notFound.text')}</p>
            <Link href="/dashboard/contacts" className={styles.stateLink}>
              {t('contactDetail.notFound.back')}
            </Link>
          </div>
        </div>
      </>
    );
  }

  if (state === 'error' || (state === 'loading' && !contact) || !contact) {
    return (
      <>
        <PageHeader title={t('shell.items.contacts.name')} />
        <div className={styles.content}>
          {state === 'error' ? (
            <div className={styles.state} role="alert">
              <p>{t('contactDetail.error')}</p>
              <InboxButton icon={RotateCcw} onClick={() => setAttempt((n) => n + 1)}>
                {t('today.retry')}
              </InboxButton>
            </div>
          ) : (
            <div className={styles.skeleton} aria-busy="true" aria-label={t('contactDetail.loading')}>
              <div className={styles.skCol}>
                <div className={styles.skCard} />
                <div className={styles.skCard} />
              </div>
              <div className={styles.skCol}>
                <div className={styles.skCard} />
              </div>
            </div>
          )}
        </div>
      </>
    );
  }

  const name = nameOf(contact);
  const latest = latestConversation(conversations);
  const channel = contact.source_channel ? getChannelMeta(contact.source_channel) : null;
  const since = new Intl.DateTimeFormat(language === 'es' ? 'es-CO' : 'en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(org?.timeZone ? { timeZone: org.timeZone } : {}),
  }).format(new Date(contact.created_at));
  const contactLine = [contact.email, contact.phone].filter(Boolean).join(' · ');

  const actions = (
    <div className={styles.actions}>
      {latest && (
        <Link href={`/dashboard/conversations/${latest.id}`} className={styles.inboxLink}>
          <Inbox size={16} aria-hidden="true" />
          <span>{t('contactDetail.openInbox')}</span>
        </Link>
      )}
      <ScheduleAppointmentButton
        preset={{ contact: { id: contact.id, name: contact.name, phone: contact.phone }, agentId: contact.agent_id }}
        compactLabel
      />
      <InboxButton icon={Pencil} onClick={() => setEditing(true)} compactLabel>
        {t('contactDetail.edit.open')}
      </InboxButton>
      {canManage ? (
        <InboxButton icon={Trash2} variant="danger" iconOnly onClick={() => setConfirmDelete(true)}>
          {t('contactDetail.delete.open')}
        </InboxButton>
      ) : (
        <p className={styles.memberHint}>{t('contactDetail.delete.onlyManagers')}</p>
      )}
    </div>
  );

  return (
    <>
      <PageHeader title={name} actions={actions} />
      <div className={styles.content}>
        {back}
        <div className={styles.layout} aria-busy={state === 'loading' || undefined}>
          <div className={styles.col}>
            <section className={styles.profile} aria-label={t('contactDetail.profile')}>
              <div className={styles.top}>
                <ContactAvatar name={name} src={contact.avatar_url} size="lg" />
                <div className={styles.who}>
                  <b className={styles.name}>{name}</b>
                  {contactLine && <span className={styles.line}>{contactLine}</span>}
                  <span className={styles.line}>
                    {channel && <span className={styles.channel}>{channel.label}</span>}
                    {t('contactDetail.since', { date: since })}
                    {contact.agent_name && ` · ${contact.agent_name}`}
                  </span>
                </div>
                <div className={styles.score}>
                  {contact.ai_score === null ? (
                    <ScorePill score={null} label="" />
                  ) : (
                    <b className={styles.scoreValue}>{contact.ai_score}</b>
                  )}
                  <span className={styles.scoreLabel}>{t('contactDetail.scoreLabel')}</span>
                </div>
              </div>
              <div className={styles.stageRow}>
                <span className={styles.stageLabel} aria-hidden="true">
                  {t('contactDetail.stage.label')}
                </span>
                <StageSwitch value={contact.funnel_stage} onChange={(s) => void changeStage(s)} disabled={stageBusy} />
                {contact.funnel_updated_at && (
                  <span className={styles.stageWhen}>
                    {t('contactDetail.stage.changed', {
                      stage: t(`contacts.stages.${contact.funnel_stage}`),
                      when: relativeTime(contact.funnel_updated_at, language),
                    })}
                  </span>
                )}
              </div>
              {contact.tags?.length > 0 && (
                <ul className={styles.tags} aria-label={t('contactDetail.tags')}>
                  {contact.tags.map((tag, i) => (
                    <li key={`${tag}-${i}`} className={styles.tag}>
                      {tag}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <ContactSummaryCard summary={contact.ai_summary} service={contact.ai_service} onReanalyze={reanalyze} />
            <ContactNotesCard notes={contact.notes} onSave={saveNotes} />
            <ContactConversationsCard conversations={conversations} />
          </div>
          <div className={styles.col}>
            <ContactVariablesCard variables={contact.custom_variables ?? {}} />
            <ContactActivity events={timeline} timeZone={org?.timeZone} />
          </div>
        </div>
      </div>

      {editing && (
        <ContactEditDialog
          initial={{ name: contact.name ?? '', email: contact.email ?? '', phone: contact.phone ?? '' }}
          onClose={() => setEditing(false)}
          onSave={saveEdit}
        />
      )}
      {canManage && confirmDelete && (
        <InboxDialog
          title={t('contactDetail.delete.title', { name })}
          role="alertdialog"
          describedBy="contact-delete-text"
          onClose={() => !deleting && setConfirmDelete(false)}
          footer={
            <>
              <InboxButton onClick={() => setConfirmDelete(false)} disabled={deleting} data-autofocus>
                {t('contactDetail.delete.cancel')}
              </InboxButton>
              <InboxButton variant="danger" icon={Trash2} loading={deleting} onClick={() => void remove()}>
                {t('contactDetail.delete.confirm')}
              </InboxButton>
            </>
          }
        >
          <p id="contact-delete-text" className={styles.deleteText}>
            {t('contactDetail.delete.text', { count: conversations.length })}
          </p>
        </InboxDialog>
      )}
      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}
