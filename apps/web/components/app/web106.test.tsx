/** web-106 en la web: formato de los mensajes, errores del historial y tarjeta de coexistencia sin datos. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LanguageContext } from '../../contexts/LanguageContext';
import en from '../../i18n/app/en.json';
import es from '../../i18n/app/es.json';
import { plainMessage } from '../../lib/message-format';
import { parseWidgetMarkdown } from '../../lib/widget-markdown';
import { updatedLastMessage } from './Inbox/businessApp';
import type { ConversationRow, ThreadMessage } from './Inbox/types';

const wrap = (node: React.ReactNode, language: 'en' | 'es' = 'es') =>
  renderToStaticMarkup(<LanguageContext.Provider value={{ language, setLanguage: () => undefined, isLanguageResolved: true }}>{node}</LanguageContext.Provider>);

async function render(text: string, singleStar?: 'bold' | 'em') {
  const MessageText = (await import('./MessageText/MessageText')).default;
  return wrap(<MessageText text={text} singleStar={singleStar} />).replace(/ class="[^"]*"/g, '');
}

test('formato: negrita, cursiva, tachado, código, títulos y anidados', async () => {
  assert.equal(await render('**Planes:** y *Pro* y _nuevo_ y ~viejo~ y `x`'), '<strong>Planes:</strong> y <strong>Pro</strong> y <em>nuevo</em> y <s>viejo</s> y <code>x</code>');
  assert.equal(await render('*_todo_*'), '<strong><em>todo</em></strong>');
  assert.equal(await render('## Resumen ##\nhola'), '<strong>Resumen</strong>\nhola');
  assert.equal(await render('*uno*', 'em'), '<em>uno</em>');
});

test('formato: listas con viñetas y numeradas', async () => {
  assert.equal(await render('Planes:\n- **Básico**\n- Pro\nFin'), 'Planes:<ul><li><strong>Básico</strong></li><li>Pro</li></ul>Fin');
  assert.equal(await render('1. Uno\n\n2. Dos'), '<ol><li value="1">Uno</li></ol>\n<ol><li value="2">Dos</li></ol>');
});

test('formato: lo que no es formato queda igual', async () => {
  for (const s of ['2 * 3 = 6 * 1', '5*3*2', 'mi_archivo_final', '**', 'a ** b', '-5 grados', '3.5 kg', '@mi_usuario_x']) {
    assert.equal(await render(s), s, s);
  }
  const url = await render('Mira https://x.co/a_b_c/_d_/e*f* ya');
  assert.ok(url.includes('href="https://x.co/a_b_c/_d_/e*f*"') && !url.includes('<em>'), url);
  assert.match(await render('**https://x.co/p**'), /^<strong><a href="https:\/\/x\.co\/p"/);
});

test('seguridad: el HTML y los enlaces peligrosos salen como texto', async () => {
  const html = await render('*<script>alert(1)</script>*\n- <img src=x onerror=alert(1)>\n[ver](javascript:alert(1))');
  assert.ok(html.includes('<strong>&lt;script&gt;alert(1)&lt;/script&gt;</strong>'));
  assert.ok(!html.includes('<script') && !html.includes('<img') && !html.includes('href'));
});

test('rendimiento: texto largo con marcas sin cerrar', async () => {
  const start = Date.now();
  await render('*a _b ~c **d '.repeat(2000));
  assert.ok(Date.now() - start < 1500);
});

test('Bandeja: la burbuja muestra el formato y el error del historial en el idioma de la persona', async () => {
  const Bubble = (await import('./Inbox/ThreadBubble')).default;
  const view = (content: string, language: 'en' | 'es' = 'es', channel = 'whatsapp') => {
    const message = { id: 'm', role: 'assistant', content, metadata: {}, createdAt: '2026-12-28T15:00:00Z' } as ThreadMessage;
    return wrap(<Bubble message={message} authorName={null} continued={false} onRetry={() => undefined} onDiscard={() => undefined} channel={channel} />, language);
  };
  assert.ok(view('**Planes:**').includes('<strong>Planes:</strong>'));
  assert.ok(view('*uno*', 'es', 'web').includes('<em>uno</em>'));
  for (const old of ['[Mensaje no compatible: errors]', '[Mensaje que Meta no pudo importar]']) {
    assert.ok(view(old).includes(es.inbox.businessApp.importError));
    assert.ok(view(old, 'en').includes(en.inbox.businessApp.importError));
  }
  assert.ok(view('[Mensaje no compatible: location]').includes('[Mensaje no compatible: location]'));
  assert.equal(plainMessage('**Planes:**\n- *Pro*'), 'Planes:\n• Pro');
});

test('chat web: cursiva con guion bajo y viñetas, sin romper enlaces', () => {
  assert.deepEqual(parseWidgetMarkdown('- _hola_')[0]!.pieces, [{ kind: 'text', text: '• ' }, { kind: 'em', text: 'hola' }]);
  assert.deepEqual(parseWidgetMarkdown('https://x.co/_a_/b')[0]!.pieces, [{ kind: 'text', text: 'https://x.co/_a_/b' }]);
});

test('tarjeta de coexistencia: sin datos no dice "Importando…"', async () => {
  const { CoexistenceView } = await import('./AgentEditor/channels/WhatsAppCoexistenceCard');
  const view = (language: 'en' | 'es') =>
    wrap(
      <CoexistenceView
        status={{ connected: true, phoneNumberId: '1', connectionMode: 'coexistence', coexistenceSync: { contacts: { status: 'completed', noData: true }, history: { status: 'completed' }, canRetry: false } }}
        loadFailed={false} readOnly={false} connecting={false} step={null} onRetry={() => undefined} onConnect={() => undefined}
      />,
      language,
    );
  assert.match(view('es'), /Contactos: no había contactos para importar/);
  assert.match(view('es'), /Historial: Importado/);
  assert.match(view('en'), /Contacts: there were no contacts to import/);
});

test('lista: el último mensaje eliminado dice "Mensaje eliminado", sin texto ni autor', async () => {
  const Row = (await import('./Inbox/InboxRow')).default;
  const last = { id: 'm1', content: 'Hola gente', role: 'human' as const, sentByName: null, sentById: null };
  const revoked = updatedLastMessage(last, { id: 'm1', revoked: true });
  assert.deepEqual(revoked, { ...last, content: '', revoked: true });
  assert.equal(updatedLastMessage(last, { id: 'otro', revoked: true }), last, 'no es el último: queda igual');
  assert.equal(updatedLastMessage(last, { id: 'm1', content: 'Hola a todos', revoked: false })?.content, 'Hola a todos', 'editado');
  assert.equal(updatedLastMessage(last, { id: 'm1', revoked: false }), last, 'una reacción no cambia el texto');
  const view = (lastMessage: ConversationRow['lastMessage'], language: 'en' | 'es') => {
    const row: ConversationRow = {
      id: 'c', agentId: 'a1', agentName: 'Eva', contact: null, channel: 'whatsapp', status: 'active', takenOverBy: null, takeoverUserName: null,
      aiScore: null, lastMessageAt: '2026-12-28T15:00:00Z', createdAt: '2026-12-28T15:00:00Z', handedOffAt: null, handoffActive: false,
      needsAttention: false, waitingSince: null, lastMessage,
    };
    return wrap(<Row row={row} current={false} userId="u" now={Date.parse('2026-12-28T16:00:00Z')} onOpen={() => undefined} />, language);
  };
  for (const [language, dict] of [['es', es], ['en', en]] as const) {
    const html = view(revoked, language);
    assert.ok(html.includes(dict.inbox.row.messageDeleted), language);
    assert.ok(!html.includes('Hola gente') && !html.includes(dict.inbox.row.team), language);
    assert.ok(view(last, language).includes('Hola gente') && view(last, language).includes(dict.inbox.row.team), 'sin eliminar: como antes');
  }
});
