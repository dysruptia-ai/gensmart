import localFont from 'next/font/local';

/**
 * web-66b: Mountains of Christmas 1.003 Bold (Font Diner, Apache License 2.0: ./files/LICENSE-mountainsofchristmas.txt),
 * solo para la palabra "Navidad" / "Christmas" de la barra de anuncio. Recortada a esas letras
 * (C N a d h i m r s t v, 5 KB). Sin precarga: el navegador la baja solo cuando la barra se pinta.
 */
export const christmasDisplay = localFont({
  src: './files/mountainsofchristmas-bold-navidad.woff2',
  weight: '700',
  style: 'normal',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  fallback: ['Georgia', 'serif'],
});
