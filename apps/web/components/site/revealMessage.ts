/**
 * web-79: lleva la vista a un mensaje de resultado (éxito o error de un formulario) y le pasa el foco, para
 * que se vea en el teléfono y lo lean los lectores de pantalla. Desplazamiento suave salvo con movimiento
 * reducido; `block: 'center'` deja el mensaje lejos del header fijo (además tiene `scroll-margin-top`).
 * El elemento necesita `tabIndex={-1}`.
 */
export function revealMessage(el: HTMLElement | null, win: Pick<Window, 'matchMedia'> = window): void {
  if (!el) return;
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
  el.focus({ preventScroll: true });
}
