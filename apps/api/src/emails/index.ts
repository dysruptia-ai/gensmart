/** Correos de la plataforma: cada uno recibe datos tipados y el idioma, y devuelve `{ subject, html, text }`. */
export { welcomeEmail, type WelcomeEmailData } from './templates/welcome';
export { verifyEmail, type VerifyEmailData } from './templates/verify-email';
export { passwordResetEmail, type PasswordResetEmailData } from './templates/password-reset';
export { accountLinkedEmail, type AccountLinkedEmailData } from './templates/account-linked';
export { invitationEmail, type InvitationEmailData } from './templates/invitation';
export { orgAccessEmail, type OrgAccessEmailData } from './templates/org-access';
export { highScoreLeadEmail, type HighScoreLeadEmailData } from './templates/high-score-lead';
export { inboxWaitAlertEmail, formatWait, type InboxWaitAlertEmailData } from './templates/inbox-wait-alert';
export { partnerAppliedEmail, type PartnerAppliedEmailData } from './templates/partner-applied';
export {
  partnerApprovedEmail,
  partnerDocumentEmail,
  partnerPayoutEmail,
  partnerRejectedEmail,
  type PartnerApprovedEmailData,
  type PartnerDocumentEmailData,
  type PartnerPayoutEmailData,
  type PartnerRejectedEmailData,
} from './templates/partner-status';
export { planLimitEmail, type PlanLimitEmailData } from './templates/plan-limit';
export {
  legalNoticeEmail,
  getLegalNotice,
  LEGAL_NOTICES,
  LEGAL_NOTICE_ID,
  PLAN_CHANGES_NOTICE_ID,
  LEGAL_NOTICE_REPLY_TO,
  type LegalNoticeDefinition,
  type LegalNoticeEmailData,
} from './templates/legal-notice';
export { orgSuspendedEmail, type OrgSuspendedEmailData, type SuspensionReason } from './templates/org-suspended';
export { appointmentNewEmail, type AppointmentNewEmailData } from './templates/appointment-new';
export { appointmentConfirmedEmail, type AppointmentConfirmedEmailData } from './templates/appointment-confirmed';
export {
  agentNotificationEmail,
  agentNotificationTestEmail,
  type AgentNotificationEmailData,
  type AgentNotificationTestEmailData,
} from './templates/agent-notification';
export { wrapInternalHtml, htmlToText } from './layout';
export { getWebUrl, webUrl, APP_PATHS, WELCOME_VIDEO } from './links';
export { buildFromAddress, parseFromAddress } from './from-address';
export { toEmailLang, type EmailLang, type EmailRecipient, type RenderedEmail } from './types';
export {
  newsletterConfirmEmail,
  newsletterCampaignEmail,
  newsletterConfirmUrl,
  newsletterUnsubscribeUrl,
  newsletterTestUnsubscribeUrl,
  type NewsletterConfirmEmailData,
  type NewsletterCampaignEmailData,
  type NewsletterPostCard,
} from './templates/newsletter';
