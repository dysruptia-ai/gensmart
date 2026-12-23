/** web-105: dónde es la cita (`calendars.location`): una dirección o el enlace fijo de la videollamada. Puro. */
export type AppointmentPlace = { kind: 'address'; text: string } | { kind: 'link'; url: string };

/** Null si no hay nada. Un enlace pegado sin https:// ("meet.google.com/abc") también cuenta como enlace. */
export function appointmentPlace(location: string | null | undefined): AppointmentPlace | null {
  const text = (location ?? '').replace(/[\s\p{Cc}]+/gu, ' ').trim();
  if (!text) return null;
  if (!text.includes(' ')) {
    if (/^https?:\/\//i.test(text) && URL.canParse(text)) return { kind: 'link', url: text };
    const bare = `https://${text}`;
    if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S+$/i.test(text) && URL.canParse(bare)) return { kind: 'link', url: bare };
  }
  return { kind: 'address', text: text.replace(/[.,;]+$/, '') };
}
