import fs from 'fs';
import path from 'path';
import { isInsideDir } from './upload-paths';

/** Solo texto plano o Markdown, y pequeño: es para volver a mostrar las preguntas frecuentes del asistente (web-53). */
export const KNOWLEDGE_TEXT_TYPES = ['md', 'txt'] as const;
export const KNOWLEDGE_TEXT_MAX_BYTES = 200 * 1024;

export type KnowledgeTextResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'unsupported' | 'missing' | 'too_large' };

/**
 * Lee el texto de un archivo de conocimiento guardado en disco. Nunca sale de `dir` (uploads/knowledge),
 * solo `.md`/`.txt` y hasta 200 KB.
 */
export async function readKnowledgeText(
  file: { file_type: string; file_path: string | null },
  dir: string
): Promise<KnowledgeTextResult> {
  if (!(KNOWLEDGE_TEXT_TYPES as readonly string[]).includes(file.file_type.toLowerCase())) return { ok: false, reason: 'unsupported' };
  if (!file.file_path || !isInsideDir(file.file_path, dir)) return { ok: false, reason: 'missing' };
  try {
    const stat = await fs.promises.stat(path.resolve(file.file_path));
    if (!stat.isFile()) return { ok: false, reason: 'missing' };
    if (stat.size > KNOWLEDGE_TEXT_MAX_BYTES) return { ok: false, reason: 'too_large' };
    return { ok: true, text: await fs.promises.readFile(path.resolve(file.file_path), 'utf8') };
  } catch {
    return { ok: false, reason: 'missing' };
  }
}
