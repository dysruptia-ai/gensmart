/** Asistente «Crear agente» (web-53): pasos, plantillas y tiendas. Funciones puras. */

export type WizardStep = 'template' | 'identity' | 'store' | 'knowledge' | 'channels' | 'rules' | 'test';
const ALL_STEPS: readonly WizardStep[] = ['template', 'identity', 'store', 'knowledge', 'channels', 'rules', 'test'];

/** Los pasos visibles: «Conectar tu tienda» solo con plantillas de tiendas. */
export function stepsFor(hasStore: boolean): WizardStep[] {
  return ALL_STEPS.filter((s) => s !== 'store' || hasStore);
}

export function readStep(value: string | null): WizardStep {
  return ALL_STEPS.includes(value as WizardStep) ? (value as WizardStep) : 'template';
}

/**
 * El paso que se puede mostrar: sin borrador solo Plantilla e Identidad; un paso que no existe para esta
 * plantilla (tienda) pasa al siguiente.
 */
export function allowedStep(requested: WizardStep, opts: { hasAgent: boolean; hasStore: boolean }): WizardStep {
  if (!opts.hasAgent) return requested === 'identity' ? 'identity' : 'template';
  if (requested === 'store' && !opts.hasStore) return 'knowledge';
  return requested;
}

export interface TemplateLite {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  language: string;
  tools?: unknown[];
}

/** Las plantillas genéricas sembradas: en español tienen el `name` en inglés, se muestran por categoría. */
const GENERIC_NAMES: Record<string, string> = {
  'Customer Service Agent': 'customer-service',
  'Lead Capture Agent': 'sales',
  'Appointment Scheduler': 'scheduling',
  'Real Estate Agent': 'real-estate',
  'Clinic Receptionist': 'healthcare',
  'Restaurant Assistant': 'hospitality',
};

/** Clave i18n del nombre legible (`agentWizard.templates.names.<cat>`), o null = usar `name`. */
export function genericNameKey(t: Pick<TemplateLite, 'name' | 'category'>): string | null {
  const cat = GENERIC_NAMES[t.name];
  return cat && cat === t.category ? cat : null;
}

/** Tiendas con conexión en Herramientas: id del perfil MCP → nombre de marca. */
export const STORES: Record<string, string> = {
  mastershop: 'Mastershop',
  woocommerce: 'WooCommerce',
  tiendanube: 'Tiendanube',
  venndelo: 'Venndelo',
  dropi: 'Dropi',
};

/**
 * El proveedor MCP que pide una plantilla de tienda: la herramienta `mcp` de la plantilla nombra la tienda
 * ("Mastershop MCP", "Dropi"…). null = no es de tienda (o no se pudo mapear).
 */
export function storeProviderOf(t: Pick<TemplateLite, 'tools'> | null | undefined): string | null {
  for (const raw of t?.tools ?? []) {
    if (!raw || typeof raw !== 'object') continue;
    const tool = raw as { type?: unknown; name?: unknown; description?: unknown };
    if (tool.type !== 'mcp') continue;
    const text = `${String(tool.name ?? '')} ${String(tool.description ?? '')}`.toLowerCase();
    const id = Object.keys(STORES).find((k) => text.includes(k));
    if (id) return id;
  }
  return null;
}

/**
 * web-71c: el idioma en que se escriben objetivo, tono y reglas dentro del prompt: el del bloque que ya
 * existe, si no el de la plantilla elegida, y si no (desde cero) el de la interfaz.
 */
export function promptLanguageFor(
  template: Pick<TemplateLite, 'language'> | null | undefined,
  uiLang: 'es' | 'en',
  existingBlockLang?: 'es' | 'en'
): 'es' | 'en' {
  if (existingBlockLang) return existingBlockLang;
  if (template?.language === 'es' || template?.language === 'en') return template.language;
  return uiLang;
}

/** Las plantillas a mostrar: las del idioma pedido más las de tiendas (que solo existen en español). */
export function visibleTemplates<T extends TemplateLite>(all: readonly T[], lang: string): T[] {
  return all.filter((t) => t.language === lang || storeProviderOf(t) !== null);
}

/** Las del otro idioma (sin las de tiendas, que ya se ven siempre). */
export function otherLanguageTemplates<T extends TemplateLite>(all: readonly T[], lang: string): T[] {
  return all.filter((t) => t.language !== lang && storeProviderOf(t) === null);
}

/** Categorías presentes, en el orden en que llegan las plantillas. */
export function categoriesOf(list: readonly TemplateLite[]): string[] {
  const out: string[] = [];
  for (const t of list) if (t.category && !out.includes(t.category)) out.push(t.category);
  return out;
}

/** Grupo de reglas sugeridas (`agentWizard.rules.suggest.<grupo>`). */
export function ruleGroup(category: string | null | undefined, isStore: boolean): string {
  if (isStore) return 'store';
  const known = ['customer-service', 'sales', 'scheduling', 'real-estate', 'healthcare', 'hospitality'];
  return category && known.includes(category) ? category : 'general';
}

export const RULE_SUGGESTIONS = 4;
/** Las que empiezan encendidas la primera vez. */
export const RULES_ON_BY_DEFAULT = 2;
export const CUSTOM_RULES_MAX = 10;
export const RULE_MAX_LENGTH = 120;

/** Estado de los interruptores a partir de las reglas guardadas en el prompt. */
export function splitRules(saved: readonly string[], suggestions: readonly string[]): { on: boolean[]; custom: string[] } {
  return {
    on: suggestions.map((s) => saved.includes(s)),
    custom: saved.filter((r) => !suggestions.includes(r)).slice(0, CUSTOM_RULES_MAX),
  };
}

export function joinRules(suggestions: readonly string[], on: readonly boolean[], custom: readonly string[]): string[] {
  const out = suggestions.filter((_, i) => on[i]);
  for (const c of custom) {
    const v = c.replace(/\s+/g, ' ').trim().slice(0, RULE_MAX_LENGTH);
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

/**
 * Paso 1 (web-85): se puede seguir con «Desde cero» (`scratch`) o con una plantilla que existe. Sin elegir no se
 * avanza: se muestra «Elige una plantilla o «Desde cero» para seguir» junto al botón.
 */
export function templateChoiceValid(choice: string | null, templates: readonly Pick<TemplateLite, 'id'>[] | null): boolean {
  if (!choice) return false;
  if (choice === 'scratch') return true;
  return !!templates && templates.some((x) => x.id === choice);
}
