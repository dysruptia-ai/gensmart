import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import WebChatCard from './WebChatCard';
import { LanguageContext } from '../../../../contexts/LanguageContext';
import type { WebConfig } from '../editorFormat';
import en from '../../../../i18n/app/en.json';

const tw = en.agentEditor.channels.web;
const value = {
  welcome_message: 'Hola',
  bubble_text: 'Chat',
  primary_color: '#25D366',
  position: 'bottom-right',
  show_powered_by: true,
  show_ai_notice: true,
  privacy_url: '',
  privacy_contact: '',
} as WebConfig;
const noop = () => undefined;
const render = (autoInstalled: boolean | undefined, enabled = true) =>
  renderToStaticMarkup(
    <LanguageContext.Provider value={{ language: 'en', setLanguage: noop, isLanguageResolved: true }}>
      <WebChatCard agentId="00000000-0000-0000-0000-000000000001" enabled={enabled} readOnly={false} value={value} onChange={noop} onToggle={noop} notify={noop} autoInstalled={autoInstalled} />
    </LanguageContext.Provider>
  );

test('agente Tiendanube: aviso sin código ni botón Copiar', () => {
  const html = render(true);
  assert.ok(html.includes(tw.nubeTitle));
  assert.ok(html.includes(tw.nubeBody.replace(/'/g, '&#x27;')));
  assert.ok(!html.includes('widget.js'));
  assert.ok(!html.includes('data-agent-id'));
  assert.ok(!html.includes(`>${tw.copy}<`));
  assert.ok(!html.includes(tw.offHint.replace(/'/g, '&#x27;')));
});

test('agente Tiendanube con el chat apagado: mantiene el recordatorio', () => {
  const html = render(true, false);
  assert.ok(html.includes(tw.nubeTitle));
  assert.ok(html.includes(tw.offHint.replace(/'/g, '&#x27;')));
  assert.ok(!html.includes('widget.js'));
});

test('agente sin Tiendanube: igual que antes (código y Copiar, sin aviso)', () => {
  const html = render(undefined);
  assert.equal(html, render(false));
  assert.ok(html.includes('widget.js'));
  assert.ok(html.includes('data-agent-id=&quot;00000000-0000-0000-0000-000000000001&quot;'));
  assert.ok(html.includes(tw.copy));
  assert.ok(!html.includes(tw.nubeTitle));
  assert.ok(render(undefined, false).includes(tw.offHint.replace(/'/g, '&#x27;')));
});
