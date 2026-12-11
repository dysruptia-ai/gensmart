/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// web-76a / web-76d: worker y vista previa pasan el teléfono a buildSystemParts (bloque por conversación),
// cada uno con su fuente. El system estable no recibe el teléfono.
function src(file: string): string {
  return readFileSync(join(__dirname, file), 'utf8');
}

test('el worker usa channel_metadata.wa_from (no contacts.phone)', () => {
  const code = src('../workers/message.worker.ts');
  assert.match(code, /const contactPhone = contactPhoneFromConversation\(conv\.channel, conv\.channel_metadata\);/);
  assert.match(code, /buildSystemParts\(\{\s*stableBlocks,\s*contactPhone,/);
  assert.ok(!/contactPhone\s*=.*contacts?\.phone/.test(code), 'no debe leer contacts.phone');
  assert.ok(!code.includes('injectContactVariables('), 'el system estable no lleva el teléfono');
});

test('la vista previa usa el número de ejemplo', () => {
  const code = src('../routes/agents.ts');
  assert.match(code, /buildSystemParts\(\{\s*stableBlocks,\s*contactPhone: PREVIEW_CONTACT_PHONE,/);
  assert.ok(!code.includes('injectContactVariables('), 'el system estable no lleva el teléfono');
});
