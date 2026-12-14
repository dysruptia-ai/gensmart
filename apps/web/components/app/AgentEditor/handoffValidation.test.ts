import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handoffConfigUpdateSchema } from '@gensmart/shared';
import { handoffErrors, handoffPayload, hasHandoffErrors, type HandoffForm } from './editorFormat';

const form = (enabled: boolean, phone = ''): HandoffForm => ({
  enabled,
  buttonText: 'Hablar con el equipo',
  cooldownMinutes: '10',
  labelTtlHours: '24',
  contacts: [{ key: 'k1', name: '', phone, calendarIds: [] }],
});

test('traspaso apagado: el WhatsApp vacío no se valida', () => {
  const e = handoffErrors(form(false), 20);
  assert.equal(hasHandoffErrors(e), false);
});

test('traspaso encendido: el WhatsApp vacío sí es un error', () => {
  const e = handoffErrors(form(true), 20);
  assert.equal(e.contacts['k1']?.phone, 'phoneInvalid');
  assert.equal(hasHandoffErrors(e), true);
});

test('apagado: el payload descarta contactos incompletos y la API lo acepta', () => {
  const f: HandoffForm = {
    ...form(false),
    contacts: [
      { key: 'a', name: 'Ana', phone: '+57 300 123 4567', calendarIds: [] },
      { key: 'b', name: '', phone: '', calendarIds: [] },
    ],
  };
  const p = handoffPayload(f);
  assert.deepEqual(p.contacts.map((c) => c.phone), ['573001234567']);
  assert.equal(handoffConfigUpdateSchema.safeParse(p).success, true);
});

test('API: apagado con un contacto vacío pasa (se descarta); encendido falla', () => {
  const raw = { enabled: false, contacts: [{ name: '', phone: '' }] };
  const ok = handoffConfigUpdateSchema.safeParse(raw);
  assert.equal(ok.success, true);
  assert.deepEqual(ok.success && ok.data.contacts, []);
  assert.equal(handoffConfigUpdateSchema.safeParse({ ...raw, enabled: true }).success, false);
});
