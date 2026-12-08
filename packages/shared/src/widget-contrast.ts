/**
 * web-62: contraste del color de marca del widget del chat web. Una sola función: la API calcula los
 * colores con ella y los manda en GET /api/widget/:agentId/config (`on_primary`, `bubble_text_color`),
 * así la página del iframe y `public/widget.js` (que no puede importar código) usan el mismo resultado.
 */

/** Texto oscuro del widget cuando el blanco no se lee sobre el color de marca. */
export const WIDGET_DARK_TEXT = '#0c1014';
export const WIDGET_LIGHT_TEXT = '#ffffff';
/** AA para texto normal. */
export const WIDGET_MIN_CONTRAST = 4.5;

/** `#rgb` o `#rrggbb` → [r, g, b] 0–255; null si no es un color hex válido. */
export function parseHexColor(hex: string | null | undefined): [number, number, number] | null {
  if (typeof hex !== 'string') return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? m[1]!.split('').map((c) => c + c).join('') : m[1]!;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** Luminancia relativa (WCAG 2.x). */
export function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Razón de contraste entre dos colores hex (1–21). Con un color inválido, 1. */
export function contrastRatio(a: string, b: string): number {
  const ra = parseHexColor(a);
  const rb = parseHexColor(b);
  if (!ra || !rb) return 1;
  const la = relativeLuminance(ra);
  const lb = relativeLuminance(rb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Los colores del widget para un color de marca:
 * - `onPrimary`: texto e íconos sobre el color (cabecera, burbujas del visitante, enviar, burbuja
 *   flotante): blanco u oscuro, el que dé más contraste.
 * - `textOnWhite`: el color de marca como texto sobre blanco (el texto de la burbuja flotante); si no
 *   llega a 4,5:1, oscuro.
 */
export function widgetBrandColors(primary: string): { onPrimary: string; textOnWhite: string } {
  if (!parseHexColor(primary)) return { onPrimary: WIDGET_LIGHT_TEXT, textOnWhite: WIDGET_DARK_TEXT };
  const onPrimary =
    contrastRatio(primary, WIDGET_LIGHT_TEXT) >= contrastRatio(primary, WIDGET_DARK_TEXT) ? WIDGET_LIGHT_TEXT : WIDGET_DARK_TEXT;
  const textOnWhite = contrastRatio(primary, '#ffffff') >= WIDGET_MIN_CONTRAST ? primary : WIDGET_DARK_TEXT;
  return { onPrimary, textOnWhite };
}
