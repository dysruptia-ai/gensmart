/**
 * web-68: Guías de marca y logotipo (preview del diseñador: dysruptia.co/gensmart-preview/brand/).
 * Datos de la página sin `'use client'`: los usan la página (cliente) y el JSON-LD (servidor).
 * Los archivos están en `public/brand/assets/…` con las mismas carpetas y nombres del preview.
 */
import type { SiteT } from '@/lib/site-t';
import { absoluteUrl, publicPath, SITE_ORIGIN, type SiteLanguage } from '@/lib/site-routes';
import { BADGE_SIZES } from './badgeSizes';
import { breadcrumbJsonLd, type Crumb } from '../Breadcrumbs/crumbs';

/** Raíz i18n de la página. */
export const B = 'site.brand';

/** Carpeta pública de los archivos (la misma estructura de `assets/` del preview). */
export const BRAND_ASSETS = '/brand/assets';

export const BRAND_KIT = `${BRAND_ASSETS}/gensmart-brandkit.zip`;

/** Logotipo SVG: viewBox 3072 × 684. Isotipo SVG: 1000 × 1000. */
export const LOGO_SIZE = { width: 3072, height: 684 } as const;
export const ISO_SIZE = { width: 1000, height: 1000 } as const;

export const logoFile = (name: string, ext: 'svg' | 'png') => `${BRAND_ASSETS}/logo/gensmart-logo-${name}.${ext}`;
export const isoFile = (name: string, ext: 'svg' | 'png') => `${BRAND_ASSETS}/isotipo/gensmart-isotipo-${name}.${ext}`;

export type BrandSurface = 'white' | 'ink' | 'green';

export interface BrandAsset {
  /** Clave i18n (`logo.versions.<key>` o `iso.versions.<key>`). */
  key: string;
  /** Nombre del archivo sin prefijo ni extensión. */
  file: string;
  surface: BrandSurface;
  /** Ancho más angosto (las versiones de una tinta en el preview). */
  narrow?: true;
}

/** Fila de tres y fila de dos, en el orden del preview. */
export const LOGOS_TOP: readonly BrandAsset[] = [
  { key: 'colorLight', file: 'color-fondo-claro', surface: 'white' },
  { key: 'colorDark', file: 'color-fondo-oscuro', surface: 'ink' },
  { key: 'green', file: 'fondo-verde', surface: 'green' },
];
export const LOGOS_MONO: readonly BrandAsset[] = [
  { key: 'black', file: 'negro', surface: 'white', narrow: true },
  { key: 'white', file: 'blanco', surface: 'ink', narrow: true },
];

export const ISOS: readonly BrandAsset[] = [
  { key: 'ink', file: 'tinta', surface: 'ink' },
  { key: 'green', file: 'verde', surface: 'green' },
  { key: 'white', file: 'blanco', surface: 'white' },
];

export type SwatchKey = 'ui' | 'ground' | 'text' | 'buttonText' | 'logo';

/**
 * Muestras de color: valor que se copia y clase de la maqueta (`sw a`…`sw e`).
 * web-73: son los colores del sitio (`--gs-*` de components/site/SiteRoot): verde de interfaz
 * `--gs-brand-bright`, texto de botón `--gs-brand-ink`, fondo `--gs-ground`, texto `--gs-ink-100`.
 * #25D366 queda solo para el logotipo.
 */
export const SWATCHES: readonly { key: SwatchKey; hex: string }[] = [
  { key: 'ui', hex: '#3DDC84' },
  { key: 'ground', hex: '#0C1014' },
  { key: 'text', hex: '#F0F4F2' },
  { key: 'buttonText', hex: '#04170C' },
  { key: 'logo', hex: '#25D366' },
];

export const BADGE_TIERS = ['authorized', 'silver', 'gold', 'platinum', 'technology'] as const;
export type BadgeTier = (typeof BADGE_TIERS)[number];

/** Nombre visible de cada nivel (igual en los dos idiomas, como en el preview). */
export const TIER_NAMES: Record<BadgeTier, string> = {
  authorized: 'Authorized',
  silver: 'Silver',
  gold: 'Gold',
  platinum: 'Platinum',
  technology: 'Technology',
};

export const BADGE_STYLES = ['ondas-premium', 'banda-pixel', 'banda-metalica', 'clasica'] as const;
export type BadgeStyle = (typeof BADGE_STYLES)[number];

/** Versiones de los tres estilos nuevos (preview: `V3`). */
const V3 = ['transparente', 'fondo-claro', 'fondo-oscuro', 'escala-de-grises'] as const;
/** Versiones de la Clásica (preview: `VC`). */
const VC = [
  'escudo-negativo',
  'escudo-positivo',
  'escudo-monocromatico-negro',
  'escudo-monocromatico-blanco',
  'horizontal-positivo',
  'horizontal-negativo',
] as const;
export type BadgeVersion = (typeof V3)[number] | (typeof VC)[number];

export function badgeVersions(style: BadgeStyle): readonly BadgeVersion[] {
  return style === 'clasica' ? VC : V3;
}

/** Versiones que van sobre ficha clara (preview: `LT`). */
const LIGHT_VERSIONS: ReadonlySet<BadgeVersion> = new Set<BadgeVersion>([
  'fondo-claro',
  'escudo-positivo',
  'escudo-monocromatico-negro',
  'horizontal-positivo',
]);

export function isLightVersion(version: BadgeVersion): boolean {
  return LIGHT_VERSIONS.has(version);
}

export function isWideVersion(version: BadgeVersion): boolean {
  return version.startsWith('horizontal');
}

export function badgeFile(style: BadgeStyle, tier: BadgeTier, version: BadgeVersion): string {
  return `${BRAND_ASSETS}/insignias/${style}/gensmart-${style}-${tier}-${version}.png`;
}

/** Estilo y versión elegidos en el selector de insignias. */
export interface BadgeSelection {
  style: BadgeStyle;
  version: BadgeVersion;
}

export const INITIAL_BADGE: BadgeSelection = { style: 'ondas-premium', version: 'transparente' };

/**
 * Cambio del selector (preview: `fb.onclick` y `drawV`): al cambiar de estilo vuelve a su primera
 * versión; una versión que no es del estilo actual no cambia nada.
 */
export function selectBadge(
  current: BadgeSelection,
  change: { style: BadgeStyle } | { version: BadgeVersion }
): BadgeSelection {
  if ('style' in change) return { style: change.style, version: badgeVersions(change.style)[0] ?? 'transparente' };
  return badgeVersions(current.style).includes(change.version) ? { ...current, version: change.version } : current;
}

/** Las 5 fichas de la selección: imagen y descarga son el mismo archivo. */
export function badgeCards(selection: BadgeSelection) {
  return BADGE_TIERS.map((tier) => ({ tier, name: TIER_NAMES[tier], src: badgeFile(selection.style, tier, selection.version) }));
}

/** Tamaño real del PNG de una insignia (`width`/`height` para CLS 0). */
export function badgeSize(style: BadgeStyle, tier: BadgeTier, version: BadgeVersion) {
  const [width, height] = BADGE_SIZES[`${style}-${tier}-${version}`] ?? [1254, 1254];
  return { width, height };
}

/** Todos los archivos que la página enlaza o muestra (la prueba recorre que existan en `public`). */
export function allBrandFiles(): string[] {
  const files = new Set<string>([BRAND_KIT]);
  for (const l of [...LOGOS_TOP, ...LOGOS_MONO]) {
    files.add(logoFile(l.file, 'svg'));
    files.add(logoFile(l.file, 'png'));
  }
  for (const i of ISOS) {
    files.add(isoFile(i.file, 'svg'));
    files.add(isoFile(i.file, 'png'));
  }
  for (const name of ['tinta-redondeado', 'verde-circulo']) {
    files.add(isoFile(name, 'svg'));
    files.add(isoFile(name, 'png'));
  }
  for (const style of BADGE_STYLES) {
    for (const version of badgeVersions(style)) {
      for (const tier of BADGE_TIERS) files.add(badgeFile(style, tier, version));
    }
  }
  return [...files];
}

/** Ids de las secciones (anclas del índice del hero, iguales al preview). */
export const SECTION_IDS = {
  logo: 'logotipo',
  color: 'color',
  type: 'tipografia',
  badges: 'insignias',
  usage: 'uso',
  kit: 'descargas',
} as const;

export const BRAND_CRUMBS: readonly Crumb[] = [
  { id: 'home', labelKey: 'site.crumbs.home' },
  { id: 'brand', labelKey: 'site.crumbs.brand' },
];

/** JSON-LD: `WebPage` + `BreadcrumbList`. */
export function brandJsonLd(t: SiteT, lang: SiteLanguage) {
  const url = absoluteUrl(publicPath('brand', lang));
  return {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbJsonLd(BRAND_CRUMBS, t, lang),
      {
        '@type': 'WebPage',
        '@id': `${url}#page`,
        url,
        name: t('site.meta.brand.title'),
        description: t('site.meta.brand.description'),
        inLanguage: lang,
        breadcrumb: { '@id': `${url}#breadcrumb` },
        isPartOf: { '@type': 'WebSite', '@id': `${SITE_ORIGIN}/#website`, url: `${SITE_ORIGIN}/`, name: 'GenSmart' },
        primaryImageOfPage: { '@type': 'ImageObject', url: `${SITE_ORIGIN}${logoFile('color-fondo-claro', 'png')}` },
      },
    ],
  };
}
