'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCw, Shield, Trash2, UserPlus } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import AppButton from '../AppButton/AppButton';
import TextField from '../TextField/TextField';
import ActionMenu, { type ActionMenuItem } from '../ActionMenu/ActionMenu';
import InboxDialog from '../Inbox/InboxDialog';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import { validTimeZone } from '../Inbox/inboxFormat';
import { formatOrgDate } from '../Billing/billingFormat';
import { initials } from '../AppShell/useShellData';
import { useSettingsOrg } from './SettingsContext';
import { accessState, formatMonthYear, memberActions, roleKey, settingsPermissions, type Role } from './settingsFormat';
import styles from './Settings.module.css';
import team from './TeamScreen.module.css';

interface Member {
  id: string;
  name: string;
  email: string;
  role: string;
  avatar_url: string | null;
  created_at: string;
  pending: boolean;
  invitedAt: string;
}

/**
 * Equipo (web-58): personas con su rol y acceso ("Pendiente" con la fecha de la invitación), el menú de
 * cada una según lo que deja la API, invitar, reenviar la invitación y qué puede hacer cada rol.
 */
export default function TeamScreen() {
  const { t, language } = useTranslation();
  const { user, isSuspended } = useAuth();
  const { org } = useSettingsOrg();
  const timeZone = validTimeZone(org?.settings?.timezone);
  const perms = settingsPermissions(user?.role, false);

  const [members, setMembers] = useState<Member[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);
  const notify = (text: string) => setToast((prev) => ({ id: (prev?.id ?? 0) + 1, text }));
  const [inviteOpen, setInviteOpen] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const inviteBtnRef = useRef<HTMLButtonElement>(null);

  // Se vuelve a pedir subiendo `version` (después de cada cambio).
  const [version, setVersion] = useState(0);
  const load = useCallback(async () => setVersion((v) => v + 1), []);
  useEffect(() => {
    let alive = true;
    api
      .get<Member[]>('/api/organization/members')
      .then((result) => {
        if (alive) setMembers(result);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [version]);

  async function changeRole(m: Member, role: Role) {
    try {
      await api.put(`/api/organization/members/${m.id}/role`, { role });
      notify(t('settings.team.roleUpdated'));
      await load();
    } catch {
      notify(t('settings.team.roleFailed'));
    }
  }

  async function resend(m: Member) {
    try {
      await api.post(`/api/organization/members/${m.id}/resend-invite`);
      notify(t('settings.team.resent', { email: m.email }));
    } catch (err) {
      notify(err instanceof ApiError && err.status === 429 ? t('settings.team.resendTooMany') : t('settings.team.resendFailed'));
    }
  }

  if (failed) return <p className={styles.hint}>{t('settings.common.loadFailed')}</p>;

  const pendingCount = members?.filter((m) => accessState(m) === 'pending').length ?? 0;

  return (
    <>
      <section className={styles.card} aria-labelledby="team-title">
        <div className={styles.cardHead}>
          <div className={styles.cardTitleBox}>
            <h2 id="team-title" className={styles.cardTitle}>
              {t('settings.team.title')}
            </h2>
            {members && (
              <p className={styles.hint}>
                {t('settings.team.summary', { count: members.length })}
                {pendingCount > 0 && <> {t('settings.team.summaryPending', { count: pendingCount })}</>}
              </p>
            )}
          </div>
          {perms.invite && (
            <AppButton ref={inviteBtnRef} size="sm" onClick={() => setInviteOpen(true)} disabled={isSuspended}>
              <UserPlus size={16} aria-hidden="true" />
              {t('settings.team.invite')}
            </AppButton>
          )}
        </div>
        {!perms.invite && <p className={styles.small}>{t('settings.team.onlyManagersInvite')}</p>}
        {perms.invite && isSuspended && <p className={styles.small}>{t('settings.common.suspended')}</p>}

        {!members ? (
          <div className={styles.loading}>
            <Spinner size="md" />
          </div>
        ) : (
          <table className={team.table}>
            <thead>
              <tr>
                <th scope="col">{t('settings.team.colPerson')}</th>
                <th scope="col">{t('settings.team.colRole')}</th>
                <th scope="col">{t('settings.team.colAccess')}</th>
                <th scope="col" className={team.optCol}>
                  <span className={team.srOnly}>{t('settings.team.colOptions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const state = accessState(m);
                const acts = user ? memberActions({ id: user.id, role: user.role }, m) : { changeRole: false, remove: false, resend: false };
                const items: ActionMenuItem[] = [];
                if (acts.resend) items.push({ key: 'resend', label: t('settings.team.resend'), icon: RotateCw, onSelect: () => void resend(m), disabled: isSuspended });
                if (acts.changeRole) {
                  const next: Role = m.role === 'admin' ? 'member' : 'admin';
                  items.push({
                    key: 'role',
                    label: next === 'admin' ? t('settings.team.makeAdmin') : t('settings.team.makeMember'),
                    icon: Shield,
                    onSelect: () => void changeRole(m, next),
                    disabled: isSuspended,
                  });
                }
                if (acts.remove) {
                  items.push({ key: 'remove', label: t('settings.team.remove'), icon: Trash2, danger: true, dividerBefore: items.length > 0, onSelect: () => setRemoving(m), disabled: isSuspended });
                }
                const displayName = memberName(m);
                return (
                  <tr key={m.id}>
                    <td>
                      <div className={team.person}>
                        <span className={styles.avatar} aria-hidden="true">
                          {initials(displayName)}
                        </span>
                        <div className={styles.rowMain}>
                          <span className={styles.rowTitle}>
                            {displayName} {m.id === user?.id && <span className={styles.rowSub}>{t('settings.team.you')}</span>}
                          </span>
                          {displayName !== m.email && <span className={styles.rowSub}>{m.email}</span>}
                        </div>
                      </div>
                    </td>
                    <td data-label={t('settings.team.colRole')}>
                      <span className={styles.pill}>{t(roleKey(m.role))}</span>
                    </td>
                    <td data-label={t('settings.team.colAccess')}>
                      {state === 'pending' ? (
                        <div className={styles.rowMain}>
                          <span className={`${styles.pill} ${styles.warn}`}>{t('settings.team.pending')}</span>
                          <span className={styles.rowSub}>{t('settings.team.invitedOn', { date: formatOrgDate(m.invitedAt, timeZone, language) })}</span>
                        </div>
                      ) : (
                        <div className={styles.rowMain}>
                          <span className={`${styles.pill} ${styles.ok}`}>{t('settings.team.active')}</span>
                          <span className={styles.rowSub}>{t('settings.team.since', { date: formatMonthYear(m.created_at, timeZone, language) })}</span>
                        </div>
                      )}
                    </td>
                    <td className={team.optCol}>
                      {items.length > 0 && <ActionMenu items={items} label={t('settings.team.actionsFor', { name: displayName })} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className={styles.card} aria-labelledby="roles-title">
        <h2 id="roles-title" className={styles.cardTitle}>
          {t('settings.team.rolesTitle')}
        </h2>
        <dl className={team.roles}>
          {(['owner', 'admin', 'member'] as const).map((r) => (
            <div key={r} className={team.roleRow}>
              <dt>
                <span className={styles.pill}>{t(roleKey(r))}</span>
              </dt>
              <dd>{t(`settings.team.roles${r.charAt(0).toUpperCase()}${r.slice(1)}`)}</dd>
            </div>
          ))}
        </dl>
      </section>

      {inviteOpen && (
        <InviteDialog
          roles={perms.invitableRoles}
          onClose={() => setInviteOpen(false)}
          returnFocusRef={inviteBtnRef}
          onSent={(email) => {
            setInviteOpen(false);
            notify(t('settings.team.inviteSent', { email }));
            void load();
          }}
        />
      )}

      {removing && (
        <RemoveDialog
          member={removing}
          returnFocusRef={inviteBtnRef}
          onClose={() => setRemoving(null)}
          onRemoved={(name) => {
            setRemoving(null);
            // La fila y su menú desaparecen: el foco va a "Invitar persona" (si no, quedaría en <body>)
            setTimeout(() => inviteBtnRef.current?.focus(), 0);
            notify(t('settings.team.removed', { name }));
            void load();
          }}
          onFailed={() => notify(t('settings.team.removeFailed'))}
        />
      )}

      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

function InviteDialog({
  roles,
  onClose,
  onSent,
  returnFocusRef,
}: {
  roles: Role[];
  onClose: () => void;
  onSent: (email: string) => void;
  returnFocusRef: React.RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('member');
  const [error, setError] = useState<string | undefined>();
  const [sending, setSending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    setError(undefined);
    try {
      await api.post('/api/organization/members/invite', { email: email.trim(), role });
      onSent(email.trim());
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      setError(
        code === 'ALREADY_MEMBER'
          ? t('settings.team.errAlreadyMember')
          : code === 'EMAIL_IN_USE'
            ? t('settings.team.errEmailInUse')
            : t('settings.team.inviteFailed')
      );
      setSending(false);
    }
  }

  return (
    <InboxDialog
      title={t('settings.team.inviteTitle')}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      footer={
        <>
          <AppButton variant="secondary" size="sm" onClick={onClose}>
            {t('settings.common.cancel')}
          </AppButton>
          <AppButton size="sm" type="submit" form="invite-form" loading={sending} disabled={!email.trim()}>
            {t('settings.team.inviteSend')}
          </AppButton>
        </>
      }
    >
      <form id="invite-form" className={styles.dlg} onSubmit={submit}>
        <TextField
          label={t('settings.team.inviteEmail')}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={error}
          autoComplete="off"
          required
          data-autofocus
        />
        <fieldset className={team.roleChoice}>
          <legend className={styles.label}>{t('settings.team.inviteRole')}</legend>
          {roles.map((r) => (
            <label key={r} className={team.radio}>
              <input type="radio" name="invite-role" value={r} checked={role === r} onChange={() => setRole(r)} />
              <span>
                <strong>{t(roleKey(r))}</strong>
                <span className={styles.small}>{r === 'admin' ? t('settings.team.roleAdminHint') : t('settings.team.roleMemberHint')}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <p className={styles.small}>{t('settings.team.inviteNote')}</p>
      </form>
    </InboxDialog>
  );
}

function RemoveDialog({
  member,
  onClose,
  onRemoved,
  onFailed,
  returnFocusRef,
}: {
  member: Member;
  /** web-58b: la fila (y su menú) desaparece al quitar: el foco vuelve a "Invitar persona". */
  returnFocusRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onRemoved: (name: string) => void;
  onFailed: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const name = memberName(member);
  async function remove() {
    setBusy(true);
    try {
      await api.delete(`/api/organization/members/${member.id}`);
      onRemoved(name);
    } catch {
      onFailed();
      setBusy(false);
    }
  }
  return (
    <InboxDialog
      title={t('settings.team.removeTitle', { name })}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      role="alertdialog"
      describedBy="remove-member-text"
      footer={
        <>
          <AppButton variant="secondary" size="sm" onClick={onClose} data-autofocus>
            {t('settings.common.cancel')}
          </AppButton>
          <AppButton size="sm" className={styles.dangerBtn} loading={busy} onClick={() => void remove()}>
            {t('settings.team.removeConfirm')}
          </AppButton>
        </>
      }
    >
      <p id="remove-member-text" className={styles.hint}>
        {t('settings.team.removeText')}
      </p>
    </InboxDialog>
  );
}

/** Nombre visible: el correo si la persona invitada todavía tiene el nombre automático (la parte local del correo). */
function memberName(m: Member): string {
  return accessState(m) === 'pending' && m.name === m.email.split('@')[0] ? m.email : m.name || m.email;
}
