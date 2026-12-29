/**
 * web-108: lógica de la herramienta "Link de WhatsApp". Todo ocurre en el navegador: nada de aquí llama a
 * la API ni guarda el número o el mensaje.
 */
import QRCode from 'qrcode';

/** Largo máximo del mensaje predefinido (el del diseño). */
export const MESSAGE_MAX = 300;

/** Margen blanco del QR, en módulos (el mínimo que pide el estándar). */
const QR_MARGIN = 4;
/** Lado mínimo del PNG: unos 8 cm impresos a 300 ppp. */
const QR_MIN_SIZE = 1024;

/** Solo dígitos: quita `+`, espacios, guiones y paréntesis, y el prefijo internacional `00`. */
export function normalizePhone(raw: string): string {
  return raw.replace(/\D/g, '').replace(/^00/, '');
}

/** E.164: de 8 a 15 dígitos y ningún código de país empieza por 0. */
export function isValidPhone(digits: string): boolean {
  return /^[1-9]\d{7,14}$/.test(digits);
}

/** Quita medios emojis (el límite de caracteres puede cortar uno por la mitad y `encodeURIComponent` fallaría). */
function dropLoneSurrogates(text: string): string {
  return Array.from(text)
    .filter((c) => !(c.length === 1 && c >= '\uD800' && c <= '\uDFFF'))
    .join('');
}

/** `https://wa.me/<dígitos>`, con `?text=` si hay mensaje. */
export function whatsappLink(digits: string, message: string): string {
  const text = dropLoneSurrogates(message).trim();
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

export function qrFileName(digits: string): string {
  return `link-whatsapp-${digits}.png`;
}

/** QR en PNG (data URL), con módulos de un número entero de píxeles. Null si el link no cabe en un QR. */
export async function qrPng(link: string): Promise<string | null> {
  try {
    const modules = QRCode.create(link, { errorCorrectionLevel: 'M' }).modules.size + QR_MARGIN * 2;
    return await QRCode.toDataURL(link, {
      errorCorrectionLevel: 'M',
      margin: QR_MARGIN,
      width: modules * Math.ceil(QR_MIN_SIZE / modules),
      color: { dark: '#000000', light: '#ffffff' },
    });
  } catch {
    return null;
  }
}
