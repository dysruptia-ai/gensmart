/**
 * web-76: idioma en que la IA escribe los resúmenes que lee el equipo (devolución al agente, `ai_summary`
 * del contacto y de la conversación). Es el de la organización (`settings.language`, ver migración 095),
 * con la misma regla que Entrenamiento: 'en' solo si la organización lo tiene puesto; si no, español.
 */
import { query } from '../config/database';

export type SummaryLang = 'es' | 'en';

export function summaryLangFrom(value: string | null | undefined): SummaryLang {
  return value === 'en' ? 'en' : 'es';
}

export async function orgSummaryLanguage(organizationId: string): Promise<SummaryLang> {
  try {
    const r = await query<{ language: string | null }>(`SELECT settings->>'language' AS language FROM organizations WHERE id = $1`, [
      organizationId,
    ]);
    return summaryLangFrom(r.rows[0]?.language);
  } catch {
    return 'es';
  }
}

/** La instrucción que se agrega al prompt del resumen. */
export function summaryLanguageRule(lang: SummaryLang): string {
  return lang === 'en'
    ? 'Write the summary in English.'
    : 'Write the summary in Spanish (español neutro), even if the conversation or these instructions are in another language.';
}
