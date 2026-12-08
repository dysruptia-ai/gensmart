import localFont from 'next/font/local';

/**
 * Fuentes propias del layout de la plataforma (el texto es Geist y los títulos Sora, de `site.ts`).
 *
 * - Handjet 2.003 en 700: el logo del menú, Admin y "Funciona con GenSmart" del widget.
 * - web-66: Inter ya no pintaba ningún texto (todas las pantallas usan Geist) y se quitó.
 * - web-66: subconjunto `latin-ext` de Geist 1.800 y Sora 2.000 (los mismos archivos que sirve Google),
 *   solo en la plataforma, que muestra nombres escritos por clientes y contactos (Ł, ş, ő…). Con su
 *   `unicode-range`, el navegador lo baja solo si aparece uno de esos caracteres. Van antes de Geist y
 *   Sora en `--app-font-sans` / `--app-font-display`; el sitio público queda con `latin`.
 * Licencias: ./files/OFL-*.txt. Respaldos: ./fallbacks.css
 */

export const handjet = localFont({
  src: './files/handjet-latin-700.woff2',
  weight: '700',
  style: 'normal',
  display: 'swap',
  variable: '--font-logo',
  adjustFontFallback: false,
  fallback: ['Handjet Fallback'],
  // Rango "latin" de Google Fonts, el mismo de antes (alcanza para ES y EN)
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
});

// Sin `fallback` ni `preload`: solo cubre su rango; el resto de caracteres sigue a la siguiente fuente de la pila
export const geistExt = localFont({
  src: './files/geist-latin-ext-variable.woff2',
  weight: '100 900',
  style: 'normal',
  display: 'swap',
  preload: false,
  variable: '--font-geist-ext',
  adjustFontFallback: false,
  fallback: [],
  // Rango "latin-ext" de Google Fonts (next/font exige el literal aquí)
  declarations: [{ prop: 'unicode-range', value: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF' }],
});

export const soraExt = localFont({
  src: './files/sora-latin-ext-variable.woff2',
  weight: '100 800',
  style: 'normal',
  display: 'swap',
  preload: false,
  variable: '--font-sora-ext',
  adjustFontFallback: false,
  fallback: [],
  // Rango "latin-ext" de Google Fonts (next/font exige el literal aquí)
  declarations: [{ prop: 'unicode-range', value: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF' }],
});

/**
 * Roboto Medium 3.015 (OFL 1.1, ./files/OFL-roboto.txt), solo para "Continuar con Google": las pautas de
 * marca de Google piden Roboto Medium en ese botón. Sin precarga: la baja solo la pantalla que lo pinta.
 */
export const robotoMedium = localFont({
  src: './files/roboto-latin-500.woff2',
  weight: '500',
  style: 'normal',
  display: 'swap',
  preload: false,
  variable: '--font-roboto',
  adjustFontFallback: false,
  fallback: [],
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
});
