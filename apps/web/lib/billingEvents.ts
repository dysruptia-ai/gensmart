/** Window event: the dashboard trial banner asks the billing page (already open) to show the pay modal. */
export const OPEN_PAY_PLAN_EVENT = 'gensmart:open-pay-plan';

/**
 * Window event (web-57): pide al shell que vuelva a leer `/api/organization` y `/api/billing/usage`
 * (franja de prueba y avisos de uso). Lo dispara Facturación al volver de Stripe, al comprar y al
 * cambiar de plan.
 */
export const ORG_SUMMARY_REFRESH_EVENT = 'gensmart:org-summary-refresh';

export function requestOrgSummaryRefresh(): void {
  window.dispatchEvent(new Event(ORG_SUMMARY_REFRESH_EVENT));
}
