/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// web-76a: worker y vista previa aplican las variables del contacto justo
// después de renderSystemPromptWithConfig, cada uno con su fuente.
function after(file: string, anchor: string): string {
  const src = readFileSync(join(__dirname, file), 'utf8');
  const at = src.indexOf(anchor);
  assert.ok(at >= 0, `${file}: no se encontró ${anchor}`);
  return src.slice(at + anchor.length, at + anchor.length + 600);
}

test('el worker usa channel_metadata.wa_from (no contacts.phone)', () => {
  const code = after('../workers/message.worker.ts', 'let fullSystemPrompt = await renderSystemPromptWithConfig(agentId, agent.system_prompt);');
  assert.match(code, /^[\s\S]*?fullSystemPrompt = injectContactVariables\(fullSystemPrompt, \{\s*phone: contactPhoneFromConversation\(conv\.channel, conv\.channel_metadata\),/);
  const call = code.slice(code.indexOf('injectContactVariables('), code.indexOf('});') + 3);
  assert.ok(!/contacts?\.phone/.test(call), 'la llamada no debe leer contacts.phone');
});

test('la vista previa usa el número de ejemplo', () => {
  const code = after('../routes/agents.ts', 'let fullSystemPrompt = await injectConfig(agentId, rawPrompt);');
  assert.match(code, /fullSystemPrompt = injectContactVariables\(fullSystemPrompt, \{ phone: PREVIEW_CONTACT_PHONE \}\);/);
});
