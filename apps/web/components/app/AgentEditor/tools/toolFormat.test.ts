import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SECRET_MASK,
  buildConfig,
  calendarIdsOf,
  emptyForm,
  endpointSummary,
  formErrors,
  formFromTool,
  knowledgeSummary,
  readToolParam,
  typeAvailability,
  visibleTools,
  type AgentTool,
} from './toolFormat';

const tool = (p: Partial<AgentTool>): AgentTool => ({ id: 't', type: 'custom_function', name: 'x', config: {}, isEnabled: true, ...p });

test('función personalizada: ida y vuelta sin perder campos', () => {
  const t = tool({
    name: 'Consultar inventario',
    description: 'Cuando pregunten por stock',
    config: {
      endpointUrl: 'https://api.ejemplo.co/stock',
      httpMethod: 'get',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': SECRET_MASK },
      auth: { type: 'api_key_header', headerName: 'X-Key', apiKey: SECRET_MASK },
      params: [{ name: 'producto', type: 'string', required: true }],
      bodyTemplate: { a: '{{producto}}' },
      responseMapping: { path: 'data', format: '' },
      timeoutMs: 15000,
    },
  });
  const f = formFromTool(t);
  assert.equal(f.httpMethod, 'GET');
  assert.equal(f.authSecret, '', 'la máscara no se muestra');
  assert.equal(f.authSecretStored, true);
  assert.equal(f.timeoutSeconds, 15);
  const cfg = buildConfig(f);
  assert.deepEqual(cfg['auth'], { type: 'api_key_header', headerName: 'X-Key', apiKey: SECRET_MASK }, 'vacío = se conserva la guardada');
  assert.deepEqual(cfg['headers'], { 'Content-Type': 'application/json', 'X-Api-Key': SECRET_MASK });
  assert.deepEqual(cfg['bodyTemplate'], { a: '{{producto}}' });
  assert.equal(cfg['timeoutMs'], 15000);
  assert.deepEqual(cfg['params'], [{ name: 'producto', type: 'string', required: true }]);
  const changed = buildConfig({ ...f, authSecret: 'nueva' });
  assert.equal((changed['auth'] as Record<string, unknown>)['apiKey'], 'nueva');
});

test('errores del formulario', () => {
  assert.deepEqual(formErrors(emptyForm('custom_function')), ['name', 'endpointUrl']);
  const f = { ...emptyForm('custom_function'), name: 'a', endpointUrl: 'https://httpbin.org/get', authType: 'bearer' as const };
  assert.deepEqual(formErrors(f), ['authSecret']);
  assert.deepEqual(formErrors({ ...f, authSecretStored: true }), []);
  assert.deepEqual(formErrors({ ...emptyForm('email_notification'), name: 'a', emailRecipient: 'no' }), ['emailRecipient']);
});

test('agenda: calendarios nuevos y viejos', () => {
  assert.deepEqual(calendarIdsOf({ calendar_ids: ['a', 'b'] }), ['a', 'b']);
  assert.deepEqual(calendarIdsOf({ calendar_id: 'c' }), ['c']);
  assert.deepEqual(calendarIdsOf({}), []);
  const cfg = buildConfig({ ...emptyForm('scheduling'), calendarIds: ['a', 'b'] });
  assert.equal(cfg['calendar_id'], 'a');
});

test('MCP: los encabezados guardados vuelven con el marcador de conservar', () => {
  const f = formFromTool(tool({ type: 'mcp', config: { server_url: 'https://m', headers: [{ key: 'X-K', value_encrypted: 'zz' }], providerId: 'dropi' } }));
  assert.deepEqual(f.mcpHeaders, [{ key: 'X-K', value: '••••••••' }]);
  assert.equal(buildConfig(f)['providerId'], 'dropi');
});

test('límites por plan', () => {
  const two = [tool({ type: 'custom_function' }), tool({ type: 'custom_function' })];
  assert.deepEqual(typeAvailability('solo', 'custom_function', []), { kind: 'locked' });
  assert.deepEqual(typeAvailability('starter', 'custom_function', two), { kind: 'full', limit: 2 });
  assert.deepEqual(typeAvailability('pro', 'custom_function', two), { kind: 'ok' });
  assert.deepEqual(typeAvailability('starter', 'mcp', []), { kind: 'locked' });
  assert.deepEqual(typeAvailability('enterprise', 'mcp', two), { kind: 'ok' });
  assert.deepEqual(typeAvailability('solo', 'scheduling', []), { kind: 'ok' });
});

test('resúmenes y lista', () => {
  assert.equal(endpointSummary('get', 'https://api.floristeria-ana.co/stock?x=1'), 'GET api.floristeria-ana.co/stock');
  assert.equal(endpointSummary('POST', 'https://httpbin.org/'), 'POST httpbin.org');
  assert.deepEqual(
    knowledgeSummary([
      { type: 'pdf', status: 'ready' },
      { type: 'web', status: 'processing' },
      { type: 'txt', status: 'error' },
    ]),
    { files: 2, pages: 1, processing: 1, errors: 1 }
  );
  assert.deepEqual(visibleTools([tool({ type: 'rag' }), tool({ id: 'b' })]).map((t) => t.id), ['b']);
  assert.equal(readToolParam('new'), 'new');
  assert.equal(readToolParam('../x'), null);
  assert.equal(readToolParam('0e5a3c1e-1111-4222-8333-444455556666'), '0e5a3c1e-1111-4222-8333-444455556666');
});

test('calendarios: cuerpos de crear y editar como en producción', async () => {
  const { DEFAULT_CALENDAR_FORM, calendarBody, calendarFormFrom, toggleDay } = await import('../../Calendars/calendarForm');
  const form = { ...DEFAULT_CALENDAR_FORM, name: 'Taller' };
  assert.deepEqual(calendarBody(form, 'ag-1'), {
    name: 'Taller',
    agentId: 'ag-1',
    timezone: 'UTC',
    availableDays: [1, 2, 3, 4, 5],
    availableHours: { start: '09:00', end: '17:00' },
    slotDuration: 30,
    bufferMinutes: 15,
    maxAdvanceDays: 30,
    notificationEmail: null,
    serviceLabel: null,
    location: null,
  });
  assert.equal(calendarBody(form)['agentId'], undefined, 'editar no manda agentId');
  const back = calendarFormFrom({
    id: 'c',
    name: 'Entregas',
    timezone: 'America/Bogota',
    available_days: [6, 7],
    available_hours: { start: '08:00', end: '12:00' },
    slot_duration: 45,
    buffer_minutes: 0,
    max_advance_days: 10,
    notification_email: 'a@b.co',
  });
  assert.equal(back.timezone, 'America/Bogota');
  assert.equal(back.bufferMinutes, 0, '0 minutos entre citas se respeta al editar');
  assert.equal(calendarFormFrom({ id: 'x', name: 'y' }).bufferMinutes, 15);
  assert.deepEqual(calendarBody(back)['availableHours'], { start: '08:00', end: '12:00' });
  assert.deepEqual(toggleDay([1, 3], 2), [1, 2, 3]);
  assert.deepEqual(toggleDay([1, 2, 3], 2), [1, 3]);
});

test('catálogo: Base de conocimiento está y no crea herramienta', async () => {
  const { CATALOG_ITEMS, CREATABLE_TYPES, catalogCreatesTool, readToolParam: read } = await import('./toolFormat');
  assert.ok(CATALOG_ITEMS.includes('knowledge'));
  assert.equal(catalogCreatesTool('knowledge'), false, 'elegirla no llama a POST /tools');
  assert.ok(CREATABLE_TYPES.every((t) => catalogCreatesTool(t)));
  assert.ok(!(CREATABLE_TYPES as readonly string[]).includes('knowledge'));
  assert.equal(read('knowledge'), 'knowledge');
});

void test('web-71b: calendario nuevo con la zona de la organización; editar conserva la suya', async () => {
  const { DEFAULT_CALENDAR_FORM, calendarFormFrom, calendarTimezoneOptions, newCalendarForm } = await import('../../Calendars/calendarForm');
  assert.equal(newCalendarForm('America/Bogota').timezone, 'America/Bogota');
  assert.equal(newCalendarForm(undefined).timezone, DEFAULT_CALENDAR_FORM.timezone);
  assert.equal(newCalendarForm(null).timezone, 'UTC');
  assert.equal(calendarFormFrom({ id: 'c', name: 'Citas', timezone: 'Europe/Madrid' }).timezone, 'Europe/Madrid');
  // una zona fuera de la lista se ofrece igual (no se pierde al editar ni al crear con la de la organización)
  assert.equal(calendarTimezoneOptions('America/Asuncion')[0], 'America/Asuncion');
  assert.equal(calendarTimezoneOptions('America/Bogota').filter((tz) => tz === 'America/Bogota').length, 1);
});
