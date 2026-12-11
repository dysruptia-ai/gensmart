/**
 * web-78: los tres datos de contacto (nombre, correo, teléfono) con los que nace un agente nuevo, y la
 * regla para saber si un agente ya los tiene. Una sola fuente para el servidor (crear agente, plantillas,
 * instrucciones de captura) y el editor web (sugerencia "Agregar nombre, correo y teléfono").
 */

/** Nombres de dato que el servidor copia a las columnas del contacto (respaldo cuando no hay `mapsTo`). */
export const NAME_FIELD_PATTERNS: readonly string[] = [
  'name', 'nombre', 'full_name', 'fullname', 'user_name', 'username',
  'first_name', 'customer_name', 'nombre_completo', 'client_name',
  'contact_name', 'persona', 'nombre_cliente',
];

export const EMAIL_FIELD_PATTERNS: readonly string[] = [
  'email', 'correo', 'email_address', 'user_email', 'customer_email',
  'correo_electronico', 'mail', 'e_mail', 'contact_email', 'client_email',
];

export const PHONE_FIELD_PATTERNS: readonly string[] = [
  'phone', 'telefono', 'whatsapp', 'mobile', 'phone_number', 'user_phone',
  'celular', 'numero', 'customer_phone', 'tel', 'cell', 'numero_telefono',
  'contact_phone', 'client_phone', 'movil',
];

export type ContactField = 'name' | 'email' | 'phone';
export const CONTACT_FIELDS: readonly ContactField[] = ['name', 'email', 'phone'];

export interface DefaultContactVariable {
  name: string;
  type: 'string';
  required: false;
  description: string;
  mapsTo: ContactField;
}

const DEFAULTS: Record<'es' | 'en', Record<ContactField, { name: string; description: string }>> = {
  es: {
    name: { name: 'nombre', description: 'Nombre del cliente' },
    email: { name: 'correo', description: 'Correo electrónico del cliente' },
    phone: { name: 'telefono', description: 'Número de teléfono del cliente' },
  },
  en: {
    name: { name: 'name', description: "Customer's name" },
    email: { name: 'email', description: "Customer's email address" },
    phone: { name: 'phone', description: "Customer's phone number" },
  },
};

function langOf(language: string | null | undefined): 'es' | 'en' {
  return typeof language === 'string' && language.toLowerCase().startsWith('es') ? 'es' : 'en';
}

export function defaultContactVariable(field: ContactField, language: string | null | undefined): DefaultContactVariable {
  const d = DEFAULTS[langOf(language)][field];
  return { name: d.name, type: 'string', required: false, description: d.description, mapsTo: field };
}

/** Nombre, correo y teléfono, opcionales y editables, en el idioma dado (es o en; cualquier otro → en). */
export function defaultContactVariables(language: string | null | undefined): DefaultContactVariable[] {
  return CONTACT_FIELDS.map((f) => defaultContactVariable(f, language));
}

/**
 * Campo del contacto al que va un dato, con la misma regla que `syncVariableToContact`: primero `mapsTo`;
 * sin `mapsTo` (o `none`), por el nombre del dato.
 */
export function contactFieldOf(variable: unknown): ContactField | null {
  if (!variable || typeof variable !== 'object') return null;
  const v = variable as { name?: unknown; mapsTo?: unknown };
  if (v.mapsTo === 'name' || v.mapsTo === 'email' || v.mapsTo === 'phone') return v.mapsTo;
  if (v.mapsTo !== undefined && v.mapsTo !== null && v.mapsTo !== 'none') return null;
  const name = typeof v.name === 'string' ? v.name.toLowerCase() : '';
  if (NAME_FIELD_PATTERNS.includes(name)) return 'name';
  if (EMAIL_FIELD_PATTERNS.includes(name)) return 'email';
  if (PHONE_FIELD_PATTERNS.includes(name)) return 'phone';
  return null;
}

/**
 * Quién es el dato, sin el "de quién": `patient_name` → `name`, `telefono_cliente` → `telefono`,
 * `guest_phone` → `phone`. Mismas reglas en la migración 105 (SQL).
 */
export function contactVariableBaseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/^(customer|client|guest|patient|contact|user)_/, '')
    .replace(/_(cliente|paciente|client|customer|contacto|contact)$/, '');
}

/**
 * El campo de contacto que un dato ya cubre, para no agregar otro igual (web-78). Más amplio que
 * `contactFieldOf`: también reconoce `patient_name`, `guest_phone`, `email_cliente`… No cambia qué se copia
 * al contacto (eso sigue la regla de `syncVariableToContact`).
 */
export function coveredContactField(variable: unknown): ContactField | null {
  const direct = contactFieldOf(variable);
  if (direct) return direct;
  if (!variable || typeof variable !== 'object') return null;
  const v = variable as { name?: unknown; mapsTo?: unknown };
  if (v.mapsTo !== undefined && v.mapsTo !== null && v.mapsTo !== 'none') return null;
  if (typeof v.name !== 'string') return null;
  const base = contactVariableBaseName(v.name);
  if (NAME_FIELD_PATTERNS.includes(base)) return 'name';
  if (EMAIL_FIELD_PATTERNS.includes(base)) return 'email';
  if (PHONE_FIELD_PATTERNS.includes(base)) return 'phone';
  return null;
}

/** Los campos de contacto (nombre, correo, teléfono) que todavía no cubre ningún dato de la lista. */
export function missingContactFields(variables: readonly unknown[]): ContactField[] {
  const have = new Set(variables.map(coveredContactField).filter((f): f is ContactField => f !== null));
  return CONTACT_FIELDS.filter((f) => !have.has(f));
}

/**
 * Agrega al final los datos de contacto que falten, sin tocar ni duplicar los que hay. Si un nombre por
 * defecto ya lo usa otro dato (por ejemplo un `correo` que va a otro campo), no se agrega ese.
 */
export function withDefaultContactVariables<T>(
  variables: readonly T[],
  language: string | null | undefined
): Array<T | DefaultContactVariable> {
  const names = new Set(
    variables.map((v) => {
      const name = v && typeof v === 'object' ? (v as unknown as { name?: unknown }).name : undefined;
      return typeof name === 'string' ? name.toLowerCase() : '';
    })
  );
  const extra = missingContactFields(variables)
    .map((f) => defaultContactVariable(f, language))
    .filter((d) => !names.has(d.name));
  return [...variables, ...extra];
}

/** Dato que en WhatsApp ya se conoce (el número del remitente): el agente no debe pedirlo. */
export function isPhoneVariable(variable: unknown): boolean {
  if (contactFieldOf(variable) === 'phone') return true;
  return !!variable && typeof variable === 'object' && (variable as { type?: unknown }).type === 'phone';
}
