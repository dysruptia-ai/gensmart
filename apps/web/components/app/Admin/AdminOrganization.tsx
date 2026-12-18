'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, BadgeCheck, Ban, Bot, Building2, CreditCard, ExternalLink, ShieldCheck, ShieldOff, Trash2, Users } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import AppButton from '@/components/app/AppButton/AppButton';
import InboxDialog from '@/components/app/Inbox/InboxDialog';
import { agentState } from '@/components/app/Agents/agentsFormat';
import StatusPill from './StatusPill';
import { ADMIN_PLANS, formatNumber, formatUsd, planLabel, roleKey, shortDate, shortStripeId, type AdminPlan, type OrgStatus } from './adminFormat';
import styles from './Admin.module.css';

interface OrgDetail {
  id: string;
  name: string;
  slug: string;
  plan: string;
  subscriptionStatus: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  isSuspended: boolean;
  /** web-88: 'internal' = cuenta de GenSmart sin cobro. */
  billingSource?: string;
  /** web-92: suspensión manual de Admin (motivo interno, quién y cuándo). */
  manualSuspension?: { at: string; reason: string; by: string | null } | null;
  created_at: string;
  status: OrgStatus;
  firstChargeAt: string | null;
  cancelAt?: string | null;
  parent: { id: string; name: string } | null;
  subAccounts: Array<{ id: string; name: string; plan: string; messagesUsed: number }>;
  deletionScheduledAt: string | null;
  messagesUsed: number;
  familyMessagesUsed: number | null;
  aiCostUsd: number;
  aiCostPercent: number | null;
  stripeDashboardBase: string;
}

interface OrgUser {
  id: string;
  email: string;
  name: string;
  role: string;
  totpEnabled: boolean;
  lastLoginAt: string | null;
}

interface OrgAgent {
  id: string;
  name: string;
  status: string;
  inboxPausedAt: string | null;
  llmModel: string;
  /** web-65: agente de demo de un socio. */
  partnerDemoOf?: string | null;
}

interface OrgDetailResponse {
  organization: OrgDetail;
  users: OrgUser[];
  agents: OrgAgent[];
}

interface ChangePlanResponse {
  plan: string;
  trialCleared: boolean;
  reactivated: boolean;
  warning?: 'STRIPE_SUBSCRIPTION_ACTIVE';
}

/** El estado del agente con la misma regla que Agentes del cliente (`agentState`): publicado, pausado o sin publicar. */
function AgentStatePill({ agent }: { agent: Pick<OrgAgent, 'status' | 'inboxPausedAt'> }) {
  const { t } = useTranslation();
  const state = agentState(agent);
  const tone = state === 'published' ? styles.tone_ok : state === 'paused' ? styles.tone_warn : styles.tone_neutral;
  const key = state === 'published' ? 'admin.org.published' : state === 'paused' ? 'admin.org.paused' : 'admin.org.unpublished';
  return <span className={`${styles.pill} ${tone}`}>{t(key)}</span>;
}

export default function AdminOrganization() {
  const { t, language } = useTranslation();
  const params = useParams();
  const orgId = String(params['id'] ?? '');
  const router = useRouter();
  const toast = useToast();
  const [data, setData] = useState<OrgDetailResponse | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'missing'>('loading');

  const [planOpen, setPlanOpen] = useState(false);
  const [pendingPlan, setPendingPlan] = useState<AdminPlan | null>(null);
  const [changingPlan, setChangingPlan] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [resetUser, setResetUser] = useState<OrgUser | null>(null);
  const [resetting, setResetting] = useState(false);
  const [internalOpen, setInternalOpen] = useState(false);
  const [internalPlan, setInternalPlan] = useState<AdminPlan>('enterprise');
  const [savingInternal, setSavingInternal] = useState(false);
  const internalBtnRef = useRef<HTMLButtonElement>(null);
  const internalTextId = useId();
  // web-92: suspender / quitar la suspensión manual
  const [suspendOpen, setSuspendOpen] = useState(false);
  const [suspendReason, setSuspendReason] = useState('');
  const [savingSuspension, setSavingSuspension] = useState(false);
  const suspendBtnRef = useRef<HTMLButtonElement>(null);
  const suspendTextId = useId();
  const suspendReasonId = useId();

  const planBtnRef = useRef<HTMLButtonElement>(null);
  const deleteBtnRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const confirmId = useId();
  const deleteTextId = useId();
  const resetTextId = useId();

  const load = useCallback(async () => {
    try {
      setData(await api.get<OrgDetailResponse>(`/api/admin/organizations/${orgId}`));
      setState('ready');
    } catch (err) {
      setState(err instanceof ApiError && err.status === 404 ? 'missing' : 'error');
    }
  }, [orgId]);

  useEffect(() => {
    void load();
  }, [load]);

  const date = (iso: string) => shortDate(iso, language);

  if (state !== 'ready' || !data) {
    return (
      <div className={styles.body}>
        <Link href="/admin/organizations" className={styles.backLink}>
          <ArrowLeft size={15} aria-hidden="true" />
          {t('admin.org.back')}
        </Link>
        {state === 'loading' ? (
          <div className={styles.center}>
            <Spinner size="lg" />
          </div>
        ) : (
          <div className={styles.card} role="alert">
            <h1 className={styles.orgName}>{state === 'missing' ? t('admin.org.notFound') : t('admin.common.loadError')}</h1>
            {state === 'error' && (
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => void load()}>
                {t('admin.common.retry')}
              </AppButton>
            )}
          </div>
        )}
      </div>
    );
  }

  const { organization: org, users, agents } = data;
  const isSub = org.status === 'sub_account' && org.parent !== null;
  const stripeActive = !!org.stripeSubscriptionId && ['active', 'trialing'].includes(org.subscriptionStatus);
  const isInternal = org.billingSource === 'internal';
  // web-88: solo las de Stripe se pueden marcar (no Tiendanube, no subcuentas)
  const canToggleInternal = !isSub && (isInternal || (org.billingSource ?? 'stripe') === 'stripe');

  const manual = org.manualSuspension ?? null;
  // Suscripción viva en Stripe (no terminada): Admin no la toca y se le sigue cobrando
  const stripeLive = !!org.stripeSubscriptionId && !['canceled', 'incomplete_expired'].includes(org.subscriptionStatus);

  async function handleSuspension() {
    if (!manual && !suspendReason.trim()) return;
    setSavingSuspension(true);
    try {
      if (manual) {
        const res = await api.delete<{ suspended: boolean; billingReason: string | null }>(`/api/admin/organizations/${orgId}/suspension`);
        toast.success(t('admin.org.unsuspendDone'), res.suspended ? t('admin.org.unsuspendStillSuspended') : undefined);
      } else {
        await api.post(`/api/admin/organizations/${orgId}/suspension`, { reason: suspendReason.trim() });
        toast.success(t('admin.org.suspendDone', { name: org.name }));
      }
      setSuspendOpen(false);
      setSuspendReason('');
      await load();
    } catch {
      toast.error(manual ? t('admin.org.unsuspendError') : t('admin.org.suspendError'));
    } finally {
      setSavingSuspension(false);
    }
  }

  function openInternal() {
    // Por defecto Enterprise (web-88)
    setInternalPlan('enterprise');
    setInternalOpen(true);
  }

  async function handleInternal() {
    setSavingInternal(true);
    try {
      await api.put(`/api/admin/organizations/${orgId}/internal`, isInternal ? { internal: false } : { internal: true, plan: internalPlan });
      toast.success(isInternal ? t('admin.org.internalUnmarked') : t('admin.org.internalMarked', { plan: planLabel(internalPlan, t) }));
      setInternalOpen(false);
      await load();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      toast.error(
        code === 'STRIPE_SUBSCRIPTION_ACTIVE'
          ? t('admin.org.internalStripeActive')
          : code === 'STRIPE_UNAVAILABLE'
            ? t('admin.org.internalStripeUnavailable')
            : t('admin.org.internalError')
      );
    } finally {
      setSavingInternal(false);
    }
  }

  function openPlan() {
    setPendingPlan(null);
    setPlanOpen(true);
  }

  async function handlePlanChange() {
    if (!pendingPlan) return;
    setChangingPlan(true);
    try {
      const res = await api.put<ChangePlanResponse>(`/api/admin/organizations/${orgId}/plan`, { plan: pendingPlan });
      toast.success(
        t('admin.org.planDone', { plan: planLabel(res.plan, t) }),
        res.reactivated ? t('admin.org.planDoneReactivated') : t('admin.org.planDoneTrial')
      );
      if (res.warning === 'STRIPE_SUBSCRIPTION_ACTIVE') toast.warning(t('admin.org.planStripe'));
      setPlanOpen(false);
      await load();
    } catch (err) {
      toast.error(
        err instanceof ApiError && err.code === 'SUB_ACCOUNT_USES_PARENT_PLAN' ? t('admin.org.planSubAccount') : t('admin.org.planError')
      );
    } finally {
      setChangingPlan(false);
    }
  }

  const nameMatches = confirmText.trim().toLowerCase() === org.name.trim().toLowerCase();

  async function handleDelete() {
    if (!nameMatches) return;
    setDeleting(true);
    try {
      await api.delete(`/api/admin/organizations/${orgId}`, { confirmName: confirmText });
      toast.success(t('admin.org.deleted', { name: org.name }));
      router.push('/admin/organizations');
    } catch (err) {
      toast.error(err instanceof ApiError && err.code === 'HAS_SUB_ACCOUNTS' ? t('admin.org.deleteHasSubs') : t('admin.org.deleteError'));
      setDeleting(false);
    }
  }

  async function handleReset() {
    if (!resetUser) return;
    setResetting(true);
    try {
      await api.post(`/api/admin/organizations/${orgId}/reset-2fa`, { userId: resetUser.id });
      toast.success(t('admin.org.resetDone', { email: resetUser.email }));
      setResetUser(null);
      await load();
    } catch {
      toast.error(t('admin.org.resetError'));
    } finally {
      setResetting(false);
    }
  }

  const stripeLink = (path: string, id: string) => (
    <a href={`${org.stripeDashboardBase}/${path}/${id}`} target="_blank" rel="noopener noreferrer" className={styles.extLink}>
      <span className={styles.mono}>{shortStripeId(id)}</span>
      <ExternalLink size={13} aria-hidden="true" />
      <span className="gsSr">{t('admin.common.opensNewTab')}</span>
    </a>
  );

  return (
    <>
      <div className={styles.orgHead}>
        <div className={styles.orgTitle}>
          <Link href="/admin/organizations" className={styles.backLink}>
            <ArrowLeft size={15} aria-hidden="true" />
            {t('admin.org.back')}
          </Link>
          <div className={styles.orgTitleRow}>
            <h1 ref={headingRef} className={styles.orgName}>
              {org.name}
            </h1>
            <span className={styles.pill}>{planLabel(org.plan, t)}</span>
            <StatusPill org={org} linkParent />
          </div>
          <span className={styles.orgMeta}>
            <code className={styles.mono}>{org.slug}</code> · {t('admin.org.meta', { date: date(org.created_at) })}
            {org.subAccounts.length > 0 && <> · {t('admin.org.subAccounts', { count: org.subAccounts.length })}</>}
          </span>
        </div>
        <div className={styles.orgActions}>
          {isSub ? (
            <span className={styles.muted}>
              {t('admin.org.usesParentPlan')}{' '}
              <Link href={`/admin/organizations/${org.parent!.id}`} className={styles.link}>
                {org.parent!.name}
              </Link>
              .
            </span>
          ) : (
            <button ref={planBtnRef} type="button" className={styles.ghostBtn} onClick={openPlan}>
              <CreditCard size={15} aria-hidden="true" />
              {t('admin.org.changePlan')}
            </button>
          )}
          {canToggleInternal && (
            <button ref={internalBtnRef} type="button" className={styles.ghostBtn} onClick={openInternal}>
              <BadgeCheck size={15} aria-hidden="true" />
              {isInternal ? t('admin.org.internalUnmark') : t('admin.org.internalMark')}
            </button>
          )}
          <button ref={suspendBtnRef} type="button" className={manual ? styles.ghostBtn : styles.dangerBtn} onClick={() => setSuspendOpen(true)}>
            {manual ? <ShieldCheck size={15} aria-hidden="true" /> : <Ban size={15} aria-hidden="true" />}
            {manual ? t('admin.org.unsuspend') : t('admin.org.suspend')}
          </button>
          <button ref={deleteBtnRef} type="button" className={styles.dangerBtn} onClick={() => setDeleteOpen(true)}>
            <Trash2 size={15} aria-hidden="true" />
            {t('admin.org.delete')}
          </button>
        </div>
      </div>

      <div className={styles.body}>
        <div className={styles.twoCol}>
          <section className={styles.card} aria-labelledby="org-people">
            <h2 id="org-people" className={styles.cardTitle}>
              <Users size={16} aria-hidden="true" /> {t('admin.org.people', { count: users.length })}
            </h2>
            {users.length === 0 ? (
              <p className={styles.muted}>{t('admin.org.noPeople')}</p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th scope="col">{t('admin.org.colPerson')}</th>
                      <th scope="col">{t('admin.org.colRole')}</th>
                      <th scope="col">{t('admin.org.col2fa')}</th>
                      <th scope="col">{t('admin.org.colLastLogin')}</th>
                      <th scope="col">
                        <span className="gsSr">{t('admin.org.reset2fa')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <span className={styles.person}>
                            <b>{u.name}</b>
                            <span className={styles.sub}>{u.email}</span>
                          </span>
                        </td>
                        <td>{t(roleKey(u.role))}</td>
                        <td>
                          <span className={`${styles.pill} ${u.totpEnabled ? styles.tone_ok : styles.tone_neutral}`}>
                            {u.totpEnabled ? t('admin.org.on') : t('admin.org.off')}
                          </span>
                        </td>
                        <td className={styles.muted}>{u.lastLoginAt ? date(u.lastLoginAt) : t('admin.org.never')}</td>
                        <td>
                          {u.totpEnabled && (
                            <button type="button" className={styles.ghostBtn} onClick={() => setResetUser(u)}>
                              <ShieldOff size={14} aria-hidden="true" />
                              {t('admin.org.reset2fa')}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className={styles.stack}>
            {org.subAccounts.length > 0 && (
              <section className={styles.card} aria-labelledby="org-subaccounts">
                <h2 id="org-subaccounts" className={styles.cardTitle}>
                  <Building2 size={16} aria-hidden="true" /> {t('admin.org.subAccountsTitle')}
                </h2>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th scope="col">{t('admin.org.colSubAccount')}</th>
                        <th scope="col">{t('admin.org.colInheritedPlan')}</th>
                        <th scope="col" className={styles.num}>{t('admin.org.colMessages')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {org.subAccounts.map((c) => (
                        <tr key={c.id}>
                          <td>
                            <Link href={`/admin/organizations/${c.id}`} className={styles.link}>
                              {c.name}
                            </Link>
                          </td>
                          <td>{planLabel(c.plan, t)}</td>
                          <td className={styles.num}>{formatNumber(c.messagesUsed, language)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            <section className={styles.card} aria-labelledby="org-agents">
              <h2 id="org-agents" className={styles.cardTitle}>
                <Bot size={16} aria-hidden="true" /> {t('admin.org.agents', { count: agents.length })}
              </h2>
              {agents.length === 0 ? (
                <p className={styles.muted}>{t('admin.org.noAgents')}</p>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th scope="col">{t('admin.org.colAgent')}</th>
                        <th scope="col">{t('admin.org.colAgentStatus')}</th>
                        <th scope="col">{t('admin.org.colModel')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {agents.map((a) => (
                        <tr key={a.id}>
                          <td>
                            {a.name}
                            {a.partnerDemoOf && <> <span className={styles.pill}>{t('agents.demoTag')}</span></>}
                          </td>
                          <td>
                            <AgentStatePill agent={a} />
                          </td>
                          <td className={styles.mono}>{a.llmModel}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className={styles.card} aria-labelledby="org-billing">
              <h2 id="org-billing" className={styles.cardTitle}>
                <CreditCard size={16} aria-hidden="true" /> {t('admin.org.billing')}
              </h2>
              <dl className={styles.dl}>
                <dt>{t('admin.org.bStatus')}</dt>
                <dd>
                  <StatusPill org={org} linkParent />
                </dd>
                <dt>{t('admin.org.messages')}</dt>
                <dd>
                  {org.familyMessagesUsed !== null ? (
                    <>
                      {t('admin.org.messagesFamily', { count: formatNumber(org.familyMessagesUsed, language) })}
                      <span className={styles.sub}>{t('admin.org.messagesOwn', { count: formatNumber(org.messagesUsed, language) })}</span>
                    </>
                  ) : (
                    formatNumber(org.messagesUsed, language)
                  )}
                </dd>
                <dt>{t('admin.org.aiCost')}</dt>
                <dd>
                  {formatUsd(org.aiCostUsd, language)}
                  {org.aiCostPercent !== null && (
                    <span className={styles.sub}>
                      {t('admin.orgs.aiCostPercent', { percent: formatNumber(org.aiCostPercent, language) })}
                    </span>
                  )}
                </dd>
                <dt>{t('admin.org.bTrial')}</dt>
                <dd>{org.trialEndsAt ? t('admin.org.trialUntil', { date: date(org.trialEndsAt) }) : t('admin.org.noTrial')}</dd>
                <dt>{t('admin.org.bPeriod')}</dt>
                <dd>
                  {org.currentPeriodStart && org.currentPeriodEnd
                    ? `${date(org.currentPeriodStart)} – ${date(org.currentPeriodEnd)}`
                    : t('admin.common.none')}
                </dd>
                <dt>{t('admin.org.bSuspended')}</dt>
                <dd>
                  {manual
                    ? t('admin.org.suspendedManual', { date: date(manual.at), by: manual.by ?? t('admin.common.none') })
                    : org.isSuspended
                      ? t('admin.org.yes')
                      : t('admin.org.no')}
                </dd>
                {manual && (
                  <>
                    <dt>{t('admin.org.bSuspendReason')}</dt>
                    <dd className={styles.preWrap}>{manual.reason}</dd>
                  </>
                )}
                <dt>{t('admin.org.bCustomer')}</dt>
                <dd>{org.stripeCustomerId ? stripeLink('customers', org.stripeCustomerId) : t('admin.common.none')}</dd>
                <dt>{t('admin.org.bSubscription')}</dt>
                <dd>{org.stripeSubscriptionId ? stripeLink('subscriptions', org.stripeSubscriptionId) : t('admin.common.none')}</dd>
              </dl>
            </section>
          </div>
        </div>
      </div>

      {planOpen && (
        <InboxDialog
          title={t('admin.org.planDialog', { name: org.name })}
          onClose={() => {
            if (!changingPlan) setPlanOpen(false);
          }}
          returnFocusRef={planBtnRef}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => setPlanOpen(false)} disabled={changingPlan}>
                {t('admin.common.cancel')}
              </AppButton>
              <AppButton
                size="sm"
                fullWidth={false}
                loading={changingPlan}
                disabled={!pendingPlan || pendingPlan === org.plan || changingPlan}
                onClick={() => void handlePlanChange()}
              >
                {t('admin.org.assign', { plan: pendingPlan ? planLabel(pendingPlan, t) : '' })}
              </AppButton>
            </div>
          }
        >
          <fieldset className={styles.radios}>
            <legend>{t('admin.org.planLegend')}</legend>
            {ADMIN_PLANS.map((p) => (
              <label key={p} className={styles.radio}>
                <input
                  type="radio"
                  name="admin-plan"
                  value={p}
                  checked={(pendingPlan ?? org.plan) === p}
                  onChange={() => setPendingPlan(p)}
                  data-autofocus={(pendingPlan ?? org.plan) === p ? true : undefined}
                />
                {planLabel(p, t)}
                {org.plan === p && <span className={styles.radioAside}>{t('admin.org.current')}</span>}
              </label>
            ))}
          </fieldset>
          <p className={styles.note}>{t('admin.org.planNote')}</p>
          {stripeActive && <p className={styles.warnBox}>{t('admin.org.planStripe')}</p>}
        </InboxDialog>
      )}

      {internalOpen && (
        <InboxDialog
          role="alertdialog"
          describedBy={internalTextId}
          title={isInternal ? t('admin.org.internalUnmarkDialog', { name: org.name }) : t('admin.org.internalMarkDialog', { name: org.name })}
          onClose={() => {
            if (!savingInternal) setInternalOpen(false);
          }}
          returnFocusRef={internalBtnRef}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => setInternalOpen(false)} disabled={savingInternal}>
                {t('admin.common.cancel')}
              </AppButton>
              <AppButton
                size="sm"
                fullWidth={false}
                loading={savingInternal}
                disabled={savingInternal || (!isInternal && stripeActive)}
                onClick={() => void handleInternal()}
              >
                {isInternal ? t('admin.org.internalUnmarkConfirm') : t('admin.org.internalMarkConfirm')}
              </AppButton>
            </div>
          }
        >
          <p id={internalTextId} className={styles.dialogText}>
            {isInternal ? t('admin.org.internalUnmarkText') : t('admin.org.internalMarkText')}
          </p>
          {!isInternal && (
            <fieldset className={styles.radios}>
              <legend>{t('admin.org.planLegend')}</legend>
              {ADMIN_PLANS.map((p) => (
                <label key={p} className={styles.radio}>
                  <input
                    type="radio"
                    name="admin-internal-plan"
                    value={p}
                    checked={internalPlan === p}
                    onChange={() => setInternalPlan(p)}
                    data-autofocus={internalPlan === p ? true : undefined}
                  />
                  {planLabel(p, t)}
                  {org.plan === p && <span className={styles.radioAside}>{t('admin.org.current')}</span>}
                </label>
              ))}
            </fieldset>
          )}
          {!isInternal && stripeActive && <p className={styles.warnBox}>{t('admin.org.internalStripeActive')}</p>}
        </InboxDialog>
      )}

      {suspendOpen && (
        <InboxDialog
          role="alertdialog"
          describedBy={suspendTextId}
          title={manual ? t('admin.org.unsuspendDialog', { name: org.name }) : t('admin.org.suspendDialog', { name: org.name })}
          onClose={() => {
            if (!savingSuspension) setSuspendOpen(false);
          }}
          returnFocusRef={suspendBtnRef}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => setSuspendOpen(false)} disabled={savingSuspension}>
                {t('admin.common.cancel')}
              </AppButton>
              {manual ? (
                <AppButton size="sm" fullWidth={false} loading={savingSuspension} disabled={savingSuspension} onClick={() => void handleSuspension()}>
                  {t('admin.org.unsuspendConfirm')}
                </AppButton>
              ) : (
                <button
                  type="button"
                  className={`${styles.dangerBtn} ${styles.dangerSolid}`}
                  disabled={!suspendReason.trim() || savingSuspension}
                  onClick={() => void handleSuspension()}
                >
                  <Ban size={15} aria-hidden="true" />
                  {t('admin.org.suspendConfirm')}
                </button>
              )}
            </div>
          }
        >
          <p id={suspendTextId} className={styles.dialogText}>
            {manual ? t('admin.org.unsuspendText') : t('admin.org.suspendText')}
          </p>
          {!manual && org.subAccounts.length > 0 && <p className={styles.note}>{t('admin.org.suspendSubs', { count: org.subAccounts.length })}</p>}
          {!manual && stripeLive && <p className={styles.warnBox}>{t('admin.org.suspendStripeActive')}</p>}
          {!manual && (
            <>
              <label className={`${styles.field} ${styles.confirmLabel}`} htmlFor={suspendReasonId}>
                {t('admin.org.suspendReason')}
                <span className={styles.fieldHelp}>{t('admin.org.suspendReasonHelp')}</span>
              </label>
              <textarea
                id={suspendReasonId}
                className={styles.input}
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
                maxLength={500}
                rows={3}
                required
                data-autofocus
              />
            </>
          )}
        </InboxDialog>
      )}

      {deleteOpen && (
        <InboxDialog
          role="alertdialog"
          describedBy={deleteTextId}
          title={t('admin.org.deleteDialog', { name: org.name })}
          onClose={() => {
            if (deleting) return;
            setDeleteOpen(false);
            setConfirmText('');
          }}
          returnFocusRef={deleteBtnRef}
          footer={
            <div className={styles.footer}>
              <AppButton
                size="sm"
                variant="secondary"
                fullWidth={false}
                disabled={deleting}
                onClick={() => {
                  setDeleteOpen(false);
                  setConfirmText('');
                }}
              >
                {t('admin.common.cancel')}
              </AppButton>
              <button
                type="button"
                className={`${styles.dangerBtn} ${styles.dangerSolid}`}
                disabled={!nameMatches || deleting}
                onClick={() => void handleDelete()}
              >
                <Trash2 size={15} aria-hidden="true" />
                {t('admin.org.deleteConfirm')}
              </button>
            </div>
          }
        >
          <p id={deleteTextId} className={styles.dialogText}>
            {t('admin.org.deleteText', { name: org.name })}
          </p>
          {org.subAccounts.length > 0 && <p className={styles.warnBox}>{t('admin.org.deleteSubs')}</p>}
          <label className={`${styles.field} ${styles.confirmLabel}`} htmlFor={confirmId}>
            {t('admin.org.deleteLabel', { name: org.name })}
          </label>
          <input
            id={confirmId}
            className={styles.input}
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder={org.name}
            autoComplete="off"
            data-autofocus
          />
        </InboxDialog>
      )}

      {resetUser && (
        <InboxDialog
          role="alertdialog"
          describedBy={resetTextId}
          title={t('admin.org.resetDialog', { email: resetUser.email })}
          onClose={() => {
            if (!resetting) setResetUser(null);
          }}
          returnFocusRef={headingRef}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => setResetUser(null)} disabled={resetting} data-autofocus>
                {t('admin.common.cancel')}
              </AppButton>
              <button type="button" className={`${styles.dangerBtn} ${styles.dangerSolid}`} disabled={resetting} onClick={() => void handleReset()}>
                <ShieldOff size={15} aria-hidden="true" />
                {t('admin.org.resetConfirm')}
              </button>
            </div>
          }
        >
          <p id={resetTextId} className={styles.dialogText}>
            {t('admin.org.resetText', { email: resetUser.email })}
          </p>
        </InboxDialog>
      )}
    </>
  );
}
