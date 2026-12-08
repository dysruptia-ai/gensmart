/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { readKnowledgeText, KNOWLEDGE_TEXT_MAX_BYTES } from './knowledge-text';

test('readKnowledgeText (web-53)', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-ktext-'));
  const dir = path.join(root, 'knowledge');
  fs.mkdirSync(dir);
  const md = path.join(dir, 'faq.md');
  fs.writeFileSync(md, '## ¿Horario?\nDe 8 a 6.\n');
  try {
    await t.test('lee un .md dentro de la carpeta', async () => {
      assert.deepEqual(await readKnowledgeText({ file_type: 'md', file_path: md }, dir), { ok: true, text: '## ¿Horario?\nDe 8 a 6.\n' });
    });
    await t.test('no lee PDF ni Word', async () => {
      assert.deepEqual(await readKnowledgeText({ file_type: 'pdf', file_path: md }, dir), { ok: false, reason: 'unsupported' });
    });
    await t.test('nunca sale de la carpeta', async () => {
      const outside = path.join(root, 'secreto.md');
      fs.writeFileSync(outside, 'x');
      assert.deepEqual(await readKnowledgeText({ file_type: 'md', file_path: outside }, dir), { ok: false, reason: 'missing' });
      assert.deepEqual(await readKnowledgeText({ file_type: 'md', file_path: path.join(dir, '..', 'secreto.md') }, dir), { ok: false, reason: 'missing' });
      assert.deepEqual(await readKnowledgeText({ file_type: 'md', file_path: null }, dir), { ok: false, reason: 'missing' });
    });
    await t.test('archivo borrado o muy grande', async () => {
      assert.deepEqual(await readKnowledgeText({ file_type: 'txt', file_path: path.join(dir, 'no.txt') }, dir), { ok: false, reason: 'missing' });
      const big = path.join(dir, 'big.txt');
      fs.writeFileSync(big, 'a'.repeat(KNOWLEDGE_TEXT_MAX_BYTES + 1));
      assert.deepEqual(await readKnowledgeText({ file_type: 'txt', file_path: big }, dir), { ok: false, reason: 'too_large' });
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
