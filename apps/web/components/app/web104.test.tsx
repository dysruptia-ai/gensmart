/**
 * web-104 en la web: sección "Citas", plantillas con botones, marcas de la Agenda y la Bandeja, y Admin.
 * Render estático (patrón de web103.test.tsx).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WHATSAPP_SUGGESTED_TEMPLATES, type ProactiveAppointmentsConfig } from '@gensmart/shared';
import { LanguageContext } from '../../contexts/LanguageContext';
import en from '../../i18n/app/en.json';
import es from '../../i18n/app/es.json';
import { reminderTemplates, type AppointmentMetrics, type ProactiveTemplate } from './AgentEditor/proactiveFormat';
import type { AdminProactiveData } from './Admin/AdminProactive';
import { appointmentMarks, cancelledKey, type AgendaAppointment } from './Agenda/agendaFormat';
import { appointmentTag } from './Inbox/proactive';
import { editorErrors, type EditorDraft } from './Inbox/whatsappTemplates';

const noop = () => undefined;
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/[\s\u00a0\u202f]+/g, ' ');
const wrap = (node: React.ReactNode, language: 'en' | 'es' = 'es') =>
  renderToStaticMarkup(<LanguageContext.Provider value={{ language, setLanguage: noop, isLanguageResolved: true }}>{node}</LanguageContext.Provider>);

const A = es.agentEditor.proactive.appointments;
const ON: ProactiveAppointmentsConfig = { remind: true, remind_offsets_h: [24], template_id: null, offer_reschedule: true };
const tpl = (id: string, over: Partial<ProactiveTemplate> = {}): ProactiveTemplate => ({
  id, name: id, title: `Plantilla ${id}`, language: 'es', category: 'UTILITY', status: 'APPROVED', supported: true,
  params: ['nombre', 'servicio', 'fecha', 'hora', 'empresa'].map((name) => ({ name })), ...over,
});
const METRICS: AppointmentMetrics = {
  sent: 41, confirmed: 27, changeRequested: 6, rescheduled: 5, noReply: 8, skipped: { total: 9, byReason: { no_template: 6, web: 2, motivo_nuevo: 1 } },
};

async function tab(o: { appointments?: ProactiveAppointmentsConfig; hasScheduling?: boolean; whatsapp?: boolean; templates?: ProactiveTemplate[]; metrics?: AppointmentMetrics; language?: 'en' | 'es' } = {}): Promise<string> {
  const ProactiveTab = (await import('./AgentEditor/ProactiveTab')).default;
  const config = {
    enabled: false, objective: 'scheduling' as const, preset: 'scheduling' as const, quiet_hours: { start: '20:00', end: '08:00' }, template_id: null,
    cadence_mode: 'preset' as const, custom_cadence: null, use_tools: true, ...(o.appointments ? { appointments: o.appointments } : {}),
  };
  return wrap(
    <ProactiveTab
      agentId="a1" readOnly={false} notify={noop}
      preload={{
        data: { config, planAllows: true, globalEnabled: true, hasScheduling: o.hasScheduling ?? true, whatsappConnected: o.whatsapp ?? true },
        templates: { templates: o.templates ?? [], paymentWarning: null },
        metrics: { sent: 0, replied: 0, skippedByAi: 0, optedOut: 0, ...(o.metrics ? { appointments: o.metrics } : {}) },
      }}
    />,
    o.language,
  );
}

test('"Citas" solo con la agenda activa, y apagada por defecto', async () => {
  assert.ok(!plain(await tab({ hasScheduling: false })).includes(A.remind));
  const html = await tab();
  const text = plain(html);
  assert.ok(text.includes(A.remind) && text.includes(A.offer));
  assert.ok(!text.includes(A.when) && !text.includes(A.createTemplate), 'los detalles salen al encenderla');
});

test('encendida: momentos, plantillas de Utilidad que sirven, aviso y enlace a la sugerida', async () => {
  const none = await tab({ appointments: ON });
  assert.ok(plain(none).includes(A.noTemplates));
  assert.ok(none.includes('tab=whatsapp-templates&amp;agent=a1&amp;suggested=appointment_confirm'));
  assert.match(none, /<input type="checkbox" checked=""\/>24 h antes/);
  assert.match(none, /<input type="checkbox"\/>2 h antes/);

  const list = [
    tpl('buena'), tpl('mercadeo', { category: 'MARKETING' }), tpl('pendiente', { status: 'PENDING' }),
    tpl('otra_variable', { params: [{ name: 'numero_de_guia' }] }),
  ];
  assert.deepEqual(reminderTemplates(list).map((x) => x.id), ['buena']);
  const html = await tab({ appointments: ON, templates: list });
  const section = html.slice(html.indexOf(A.template));
  assert.ok(section.includes('value="buena"') && !section.includes('value="mercadeo"') && !section.includes('value="otra_variable"'));
  assert.ok(plain(html).includes(A.templateMissing));
  assert.ok(!plain(await tab({ appointments: { ...ON, template_id: 'buena' }, templates: list })).includes(A.templateMissing));
  assert.ok(plain(await tab({ appointments: { ...ON, template_id: 'borrada' }, templates: list })).includes(A.templateLost));
  assert.ok(!plain(await tab({ appointments: ON, whatsapp: false })).includes(A.template));
  assert.ok(plain(await tab({ appointments: { ...ON, remind_offsets_h: [] } })).includes(A.pickOne));
});

test('contadores y motivos, sin claves crudas en ningún idioma', async () => {
  const text = plain(await tab({ appointments: ON, metrics: METRICS }));
  assert.match(text, /Recordatorios enviados 41 Confirmadas 27 Pidieron cambiar 6 Reagendadas 5 Sin respuesta 8 Omitidos 9/);
  assert.ok(text.includes(`6 · ${A.reasons.no_template}`) && text.includes(`1 · ${A.reasons.other}`));
  for (const language of ['es', 'en'] as const) {
    assert.ok(!plain(await tab({ appointments: ON, metrics: METRICS, language })).includes('agentEditor.'), language);
  }
  assert.deepEqual(Object.keys(en.agentEditor.proactive.appointments.reasons), Object.keys(A.reasons));
});

test('editor de plantillas: botones con errores por posición y vista previa', async () => {
  const s = WHATSAPP_SUGGESTED_TEMPLATES.find((x) => x.key === 'appointment_confirm')!.es;
  const draft: EditorDraft = { title: s.title, language: 'es', category: 'UTILITY', body: s.body, footer: '', examples: s.examples, buttons: s.buttons };
  assert.equal(editorErrors(draft).any, false);
  const bad = editorErrors({ ...draft, buttons: ['Confirmo', '', 'confirmo'] });
  assert.deepEqual(Object.values(bad.buttons).map((e) => e.key), ['inbox.waTemplates.errors.button_empty', 'inbox.waTemplates.errors.button_duplicate']);
  assert.equal(bad.any, true);
  const Buttons = (await import('./Inbox/TemplateButtons')).default;
  assert.match(plain(wrap(<Buttons buttons={['Confirmo', ' ', 'Necesito cambiarla']} />)), /^ *Confirmo +Necesito cambiarla *$/);
  assert.equal(wrap(<Buttons buttons={[]} />), '');
});

const APPT: AgendaAppointment = {
  id: 'x', calendar_id: 'c', title: 'Limpieza dental', start_time: '2026-12-28T15:00:00Z', end_time: '2026-12-28T15:30:00Z', status: 'scheduled', calendar_timezone: 'America/Bogota',
};
test('Agenda: marcas y aviso al cancelar', async () => {
  assert.deepEqual(appointmentMarks(APPT), []);
  const done = { ...APPT, confirmed_at: '2026-12-27T15:05:00Z', client_reminder_sent_at: '2026-12-27T15:00:00Z' };
  assert.deepEqual(appointmentMarks({ ...done, status: 'cancelled' }), []);
  const DayPanel = (await import('./Agenda/DayPanel')).default;
  const day = (a: AgendaAppointment) => plain(wrap(<DayPanel year={2026} month={11} day={28} appointments={[a]} canBook onNew={noop} onOpen={noop} />));
  assert.ok(day(done).includes('Confirmada por el cliente') && day(done).includes('Recordatorio enviado'));
  assert.ok(!day(APPT).includes('Recordatorio enviado'));
  assert.deepEqual([undefined, { status: 'off' as const }, { status: 'sent' as const }, { status: 'not_sent' as const }].map(cancelledKey), ['cancelled', 'cancelled', 'cancelledOffered', 'cancelledNotSent']);
});

test('Bandeja: el recordatorio lleva su marca, no la del seguimiento', async () => {
  assert.equal(appointmentTag({ rescheduleOffer: { appointmentId: 'x' } }), 'offer');
  assert.equal(appointmentTag({}), null);
  const ThreadBubble = (await import('./Inbox/ThreadBubble')).default;
  const message = { id: 'm', role: 'assistant' as const, content: 'Hola Laura', createdAt: '2026-12-27T15:00:00Z', metadata: { appointmentReminder: { appointmentId: 'x', offsetH: 24 } } };
  const props = { message, continued: false } as unknown as React.ComponentProps<typeof ThreadBubble>;
  const text = plain(wrap(<ThreadBubble {...props} />));
  assert.ok(text.includes('Recordatorio de cita') && !text.includes(es.inbox.proactive.bubbleTag));
});

test('Admin: recordatorios aparte de los intentos', async () => {
  const { AdminProactiveView } = await import('./Admin/AdminProactive');
  const data: AdminProactiveData = {
    days: 30, globalEnabled: true, active: { organizations: 1, agents: 1 }, sent: 0, replied: 0, appointments: 0, orders: 0, sales: [],
    skipped: { total: 0, byReason: { ai: 0, repetition: 0, goal: 0, opted_out: 0, window: 0, requested: 0, template: 0, other: 0 } },
    failed: 0, aiCost: { totalUsd: 0, attempts: 0, averageUsd: null }, templatesSent: 0, organizations: [], reminders: METRICS,
  };
  const view = (d: AdminProactiveData) => plain(wrap(<AdminProactiveView result={{ state: 'ready', data: d } as unknown as React.ComponentProps<typeof AdminProactiveView>['result']} retry={noop} />));
  assert.match(view(data), /Recordatorios de citas .*Recordatorios enviados 41 Confirmadas 27/);
  assert.ok(!view({ ...data, reminders: undefined }).includes('Recordatorios de citas'));
});
