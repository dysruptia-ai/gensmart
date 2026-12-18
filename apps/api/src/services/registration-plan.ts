/**
 * El plan con el que empieza la prueba de una cuenta nueva (registro con contraseña, Google o cualquier
 * proveedor que use `createAccount`). Sin dependencias, para probarlo sin base (web92.test.ts).
 */

/**
 * Plans a user can grant themselves at registration. Enterprise is excluded on purpose — it's only
 * ever reachable through the "Contact sales" mailto on pricing, never a /register link, and self-
 * service signup must not be able to hand out an Enterprise trial by crafting the URL.
 */
export const SELF_SERVICE_PLANS: ReadonlySet<string> = new Set(['solo', 'starter', 'pro']);

/**
 * web-92 (decisión de GenSmart, 18 dic. 2026): sin plan, o con uno que no es de autoservicio, la prueba
 * empieza en Pro. `?plan=solo|starter|pro` (enlaces `/register?plan=…`) se respeta. Solo cuentas nuevas.
 */
export const DEFAULT_REGISTRATION_PLAN = 'pro';

export function resolveRegistrationPlan(requested: string | undefined): string {
  return requested && SELF_SERVICE_PLANS.has(requested) ? requested : DEFAULT_REGISTRATION_PLAN;
}
