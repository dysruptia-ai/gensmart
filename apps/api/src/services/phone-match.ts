/**
 * web-110: ¿dos teléfonos son el mismo, aunque uno venga sin indicativo de país? Puro, sin dependencias.
 *
 * Un número sin indicativo es del país de la organización (por su zona horaria). Si no se conoce, se acepta el
 * indicativo del otro teléfono. Comparar solo los últimos dígitos confundiría +1 305 123 4567 con el
 * 305 123 4567 de Colombia.
 */
export interface PhoneCountry {
  code: string;
  /** Cuántos dígitos tiene un número sin el indicativo. */
  national: number[];
}

const COUNTRIES: Array<PhoneCountry & { zones: string }> = [
  { code: '57', national: [10], zones: 'Bogota' },
  { code: '52', national: [10], zones: 'Mexico_City Monterrey Tijuana Cancun Merida Chihuahua Ciudad_Juarez Ojinaga Hermosillo Mazatlan Matamoros Bahia_Banderas' },
  { code: '54', national: [10], zones: 'Buenos_Aires Cordoba Mendoza Salta Tucuman Jujuy Catamarca La_Rioja San_Juan San_Luis Rio_Gallegos Ushuaia' },
  { code: '55', national: [10, 11], zones: 'Sao_Paulo Manaus Fortaleza Recife Bahia Belem Cuiaba Campo_Grande Porto_Velho Rio_Branco Boa_Vista Maceio Araguaina Santarem Noronha Eirunepe' },
  { code: '56', national: [9], zones: 'Santiago Punta_Arenas Coyhaique Easter' },
  { code: '51', national: [9], zones: 'Lima' },
  { code: '593', national: [9], zones: 'Guayaquil Galapagos' },
  { code: '598', national: [8], zones: 'Montevideo' },
  { code: '595', national: [9], zones: 'Asuncion' },
  { code: '591', national: [8], zones: 'La_Paz' },
  { code: '58', national: [10], zones: 'Caracas' },
  { code: '506', national: [8], zones: 'Costa_Rica' },
  { code: '507', national: [8], zones: 'Panama' },
  { code: '502', national: [8], zones: 'Guatemala' },
  { code: '503', national: [8], zones: 'El_Salvador' },
  { code: '504', national: [8], zones: 'Tegucigalpa' },
  { code: '505', national: [8], zones: 'Managua' },
  { code: '1', national: [10], zones: 'New_York Chicago Denver Los_Angeles Phoenix Detroit Anchorage Honolulu Toronto Vancouver Santo_Domingo Puerto_Rico' },
  { code: '34', national: [9], zones: 'Madrid Canary Ceuta' },
];

const BY_ZONE = new Map(COUNTRIES.flatMap((c) => c.zones.split(' ').map((z) => [z, c] as const)));

/** El país de una zona horaria IANA ("America/Bogota"), o null si no está en la lista. */
export function phoneCountryOfTimezone(tz: string | null | undefined): PhoneCountry | null {
  return BY_ZONE.get((tz ?? '').split('/').pop() ?? '') ?? null;
}

export const phoneDigits = (value: string): string => value.replace(/\D/g, '');

/** El número nacional con una sola escritura: sin el 1 (México) ni el 9 (Argentina) de celular, y con el 9 de Brasil. */
function nationalOf(country: PhoneCountry, digits: string): string | null {
  let n = digits;
  if ((country.code === '52' && n.length === 11 && n.startsWith('1')) || (country.code === '54' && n.length === 11 && n.startsWith('9'))) n = n.slice(1);
  if (country.code === '55' && n.length === 10 && /^..[6-9]/.test(n)) n = `${n.slice(0, 2)}9${n.slice(2)}`;
  return country.national.includes(n.length) ? n : null;
}

/** Un número con indicativo, normalizado; tal cual si no es de un país de la lista. */
function fromInternational(digits: string): string {
  for (const c of COUNTRIES) {
    const national = digits.startsWith(c.code) ? nationalOf(c, digits.slice(c.code.length)) : null;
    if (national) return c.code + national;
  }
  return digits;
}

export interface PhoneInput {
  value: string;
  /** Se sabe que trae indicativo aunque no tenga "+" (el remitente de WhatsApp). */
  international?: boolean;
}

function normalize({ value, international }: PhoneInput, country: PhoneCountry | null): { full: string; bare: boolean } {
  const raw = value.trim();
  const digits = phoneDigits(raw).replace(/^0+/, '');
  if (international || raw.startsWith('+') || raw.startsWith('00')) return { full: fromInternational(digits), bare: false };
  const national = country ? nationalOf(country, digits) : null;
  if (country && national) return { full: country.code + national, bare: false };
  return { full: fromInternational(digits), bare: country === null };
}

/** ¿Son el mismo teléfono? `country`: el de la organización, para los que vienen sin indicativo. */
export function samePhone(a: PhoneInput, b: PhoneInput, country: PhoneCountry | null): boolean {
  const x = normalize(a, country);
  const y = normalize(b, country);
  if (x.full.length < 8 || y.full.length < 8) return false;
  if (x.full === y.full) return true;
  // Sin país conocido: el que falta es el indicativo del otro
  const [short, long] = x.full.length < y.full.length ? [x, y] : [y, x];
  return short.bare && COUNTRIES.some((c) => {
    const national = nationalOf(c, short.full);
    return national !== null && long.full === c.code + national;
  });
}
