/**
 * web-97: coexistencia A5. Render estático con datos simulados (patrón de webChatCardTiendanube.test.tsx):
 * burbujas del dueño desde la app (editado, eliminado, importado), aviso del hilo, la tarjeta WhatsApp en
 * modo coexistencia frente al modo normal, y la tarjeta de coexistencia desconectada con su motivo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LanguageContext } from '../../contexts/LanguageContext';
import en from '../../i18n/app/en.json';
import es from '../../i18n/app/es.json';
import type { ThreadMessage } from './Inbox/types';
import { firstImportedId, isFromBusinessApp, ownerActive } from './Inbox/businessApp';
import { coexistenceDisconnectionKey } from './AgentEditor/channels/coexistenceErrors';

// Con el SDK de Facebook configurado, para ver que el botón de conectar sí se esconde
process.env['NEXT_PUBLIC_FACEBOOK_APP_ID'] = '123';

const noop = () => undefined;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const wrap = (node: React.ReactNode) =>
  renderToStaticMarkup(
    <LanguageContext.Provider value={{ language: 'en', setLanguage: noop, isLanguageResolved: true }}>{node}</LanguageContext.Provider>,
  );
const ba = en.inbox.businessApp;

function msg(over: Partial<ThreadMessage> & { metadata?: ThreadMessage['metadata'] } = {}): ThreadMessage {
  return { id: 'm1', role: 'human', content: 'Hola, soy Ana', metadata: {}, createdAt: '2026-12-21T15:04:00Z', ...over };
}

async function bubble(m: ThreadMessage, authorName: string | null = null): Promise<string> {
  const ThreadBubble = (await import('./Inbox/ThreadBubble')).default;
  return wrap(<ThreadBubble message={m} authorName={authorName} continued={false} onRetry={noop} onDiscard={noop} channel="whatsapp" />);
}

// ── Bandeja ──

test('burbuja business_app: marca con el celular, sin "(editado)" ni eliminado', async () => {
  const m = msg({ metadata: { source: 'business_app' } });
  assert.ok(isFromBusinessApp(m));
  const html = await bubble(m, ba.fromPhone);
  assert.ok(html.includes(ba.fromPhone));
  assert.ok(html.includes(ba.fromPhoneTag));
  assert.ok(html.includes('lucide-smartphone'));
  assert.ok(!html.includes(ba.edited));
  assert.ok(!html.includes(ba.revoked));
});

test('burbuja editada y eliminada', async () => {
  const edited = await bubble(msg({ content: 'Texto nuevo', metadata: { source: 'business_app', edited: true, edited_at: '2026-12-21T15:05:00Z' } }));
  assert.ok(edited.includes('Texto nuevo'));
  assert.ok(edited.includes(ba.edited));
  const revoked = await bubble(msg({ metadata: { source: 'business_app', revoked: true } }));
  assert.ok(revoked.includes(ba.revoked));
});

test('un humano del equipo (sin source) no cambia: sin marca del celular', async () => {
  const m = msg({ metadata: { sentBy: { id: 'u1', name: 'Luisa' } } });
  assert.ok(!isFromBusinessApp(m));
  assert.ok(!isFromBusinessApp(msg({ role: 'user', metadata: { source: 'business_app' } })));
  const html = await bubble(m, 'Luisa');
  assert.ok(html.includes('Luisa'));
  assert.ok(!html.includes(ba.fromPhoneTag));
  assert.ok(!html.includes('lucide-smartphone'));
});

test('importados: el separador va solo antes del primero', () => {
  const list = [
    msg({ id: 'a', metadata: {} }),
    msg({ id: 'b', metadata: { imported: true, source: 'business_app' } }),
    msg({ id: 'c', role: 'user', metadata: { imported: true } }),
  ];
  assert.equal(firstImportedId(list), 'b');
  assert.equal(firstImportedId([msg()]), null);
});

test('aviso del hilo: solo con la ventana en el futuro; hora y botón', async () => {
  const now = new Date('2026-12-21T15:00:00Z').getTime();
  assert.ok(ownerActive('2026-12-21T15:10:00Z', now));
  assert.ok(!ownerActive('2026-12-21T14:59:00Z', now));
  assert.ok(!ownerActive(null, now));
  assert.ok(!ownerActive('basura', now));
  const OwnerActiveNotice = (await import('./Inbox/OwnerActiveNotice')).default;
  const until = '2026-12-21T15:10:00Z';
  const html = wrap(<OwnerActiveNotice conversationId="c1" until={until} onResumed={noop} onFailed={noop} />);
  const { clockTime } = await import('./Inbox/inboxFormat');
  assert.ok(html.includes(esc(ba.ownerActive.replace('{time}', clockTime(until, 'en')))));
  assert.ok(html.includes(ba.resumeNow));
});

// ── Tarjeta WhatsApp ──

const tw = en.agentEditor.channels.whatsapp;
const base = { phoneNumberId: '111', wabaId: '222', verifyToken: null, webhookUrl: null, displayPhone: '+57 300', verifiedName: 'Tienda' };

async function card(status: Record<string, unknown>, opts: { confirm?: boolean; issue?: boolean } = {}): Promise<string> {
  const WhatsAppCard = (await import('./AgentEditor/channels/WhatsAppCard')).default;
  return wrap(
    <WhatsAppCard
      agentId="a1" enabled readOnly={false} issue={opts.issue ? { channel: 'whatsapp', kind: 'disconnected' } : null}
      onToggle={noop} onConnectionChange={noop} notify={noop} onOpenTemplates={noop}
      initialStatus={{ ...base, ...status } as never} initialConfirmDisconnect={opts.confirm}
    />,
  );
}

test('WhatsAppCard normal: igual que antes (con y sin connectionMode), reconectar y conexión manual visibles', async () => {
  const connected = await card({ connected: true }, { issue: true });
  assert.equal(connected, await card({ connected: true, connectionMode: 'cloud_api' }, { issue: true }));
  assert.ok(connected.includes(`>${en.agentEditor.channels.issue.reconnect}</button>`));
  assert.ok(!connected.includes(esc(tw.coexistenceLine)));
  const off = await card({ connected: false, phoneNumberId: null, wabaId: null });
  assert.ok(off.includes(tw.connectFacebook));
  assert.ok(off.includes(tw.manualTitle));
  const dialog = await card({ connected: true }, { confirm: true });
  assert.ok(dialog.includes(esc(tw.disconnectBody)));
  assert.ok(!dialog.includes(esc(tw.disconnectCoexistence)));
});

test('WhatsAppCard en coexistencia: sin reconectar con Facebook, con la línea y el aviso al desconectar', async () => {
  const html = await card({ connected: true, connectionMode: 'coexistence' }, { issue: true });
  assert.ok(!html.includes(`>${en.agentEditor.channels.issue.reconnect}</button>`));
  assert.ok(!html.includes(tw.connectFacebook));
  assert.ok(!html.includes(tw.manualTitle));
  assert.ok(html.includes(esc(tw.coexistenceLine)));
  assert.ok(html.includes(tw.disconnect)); // "Desconectar" sigue
  const dialog = await card({ connected: true, connectionMode: 'coexistence' }, { confirm: true });
  assert.ok(dialog.includes(esc(tw.disconnectBody)));
  assert.ok(dialog.includes(esc(tw.disconnectCoexistence)));
  assert.ok(!html.includes(tw.connectOtherNumber));
});

test('web-97b: coexistencia desconectada → línea, "Conectar otro número por la API" y conexión manual', async () => {
  const down = await card({ connected: false, coexistenceDisconnection: { reason: 'COMPANION_INACTIVITY', initiatedBy: 'SYSTEM', event: 'PARTNER_REMOVED', at: null } });
  assert.ok(down.includes(esc(tw.coexistenceDisconnectedLine)));
  assert.ok(down.includes(`>${tw.connectOtherNumber}</span></button>`));
  assert.ok(!down.includes(`>${tw.connectFacebook}</span></button>`));
  assert.ok(down.includes(tw.manualTitle));
  assert.ok(!down.includes(esc(tw.description)));
  assert.ok(!down.includes(esc(tw.coexistenceLine)));
  // Sin conectar y sin pasado de coexistencia: igual que antes
  const plain = await card({ connected: false, phoneNumberId: null, wabaId: null });
  assert.ok(plain.includes(`>${tw.connectFacebook}</span></button>`));
  assert.ok(!plain.includes(tw.connectOtherNumber));
});

// ── Tarjeta de coexistencia desconectada ──

test('motivo de la desconexión en lenguaje claro', async () => {
  const k = (reason: string | null, event = 'PARTNER_REMOVED', initiatedBy: string | null = null) =>
    coexistenceDisconnectionKey({ reason, event, initiatedBy }).split('.').pop();
  assert.equal(k('COMPANION_INACTIVITY'), 'reasonInactivity');
  assert.equal(k('PHONE_NUMBER_CHANGED'), 'reasonNumberChange');
  assert.equal(k('USER_INITIATED'), 'reasonPhoneApp');
  assert.equal(k('PARTNER_REMOVED', 'PARTNER_REMOVED', 'USER'), 'reasonPhoneApp');
  assert.equal(k('ACCOUNT_OFFBOARDED', 'ACCOUNT_OFFBOARDED'), 'reasonOffboarded');
  assert.equal(k('ALGO_NUEVO'), 'reasonOther');

  const { CoexistenceView } = await import('./AgentEditor/channels/WhatsAppCoexistenceCard');
  const td = en.agentEditor.channels.coexistence.disconnected;
  const html = wrap(
    <CoexistenceView
      status={{ connected: false, phoneNumberId: '111', connectionMode: null,
        coexistenceDisconnection: { reason: 'COMPANION_INACTIVITY', initiatedBy: 'SYSTEM', event: 'PARTNER_REMOVED', at: '2026-12-20T10:00:00Z' } }}
      loadFailed={false} readOnly={false} connecting={false} step={null} onRetry={noop} onConnect={noop}
    />,
  );
  assert.ok(html.includes(td.title));
  assert.ok(html.includes(esc(td.reasonInactivity)));
  assert.ok(html.includes(esc(td.historyNote)));
  assert.ok(html.includes(td.reconnect));
  assert.ok(!html.includes(esc(en.agentEditor.channels.coexistence.requirementsTitle)));
});

test('textos nuevos en es y en', () => {
  for (const d of [en, es]) {
    for (const v of [...Object.values(d.inbox.businessApp), ...Object.values(d.agentEditor.channels.coexistence.disconnected)]) {
      assert.ok(typeof v === 'string' && v.length > 0);
    }
    assert.ok(d.agentEditor.channels.whatsapp.errors.useCoexistence);
    assert.ok(d.agentEditor.channels.whatsapp.disconnectCoexistence);
  }
  assert.ok(!/\b(tenés|podés|usá|conectá|abrí)\b/.test(JSON.stringify(es.inbox.businessApp) + JSON.stringify(es.agentEditor.channels.coexistence.disconnected)));
});
