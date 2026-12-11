/**
 * web-71c: reglas de la plataforma al final del prompt del sistema, las mismas en el chat de prueba
 * (`routes/agents.ts`) y en las conversaciones reales (`workers/message.worker.ts`).
 *
 * Un agente sin información del negocio respondió "Nos especializamos en [breve descripción de lo que
 * ofrece tu empresa]": el modelo inventó un marcador. Estas reglas lo evitan sin cambiar los prompts
 * guardados y sin filtrar respuestas.
 *
 * No incluye el nombre del negocio (`organizations.name`): una cuenta de agencia atiende varias marcas y
 * una subcuenta puede llamarse distinto de la marca del agente; ese nombre podría llevar al agente a
 * presentarse con la marca equivocada. El nombre que vale es el que dice el prompt del agente.
 *
 * Se refiere solo al texto que se le escribe a la persona: no toca las variables `{{…}}` (`{{config.*}}` ya
 * resueltas; `{{contacto.*}}` con su valor en el bloque por conversación, web-76d), las herramientas, los JSON que piden las herramientas ni la captura de datos, ni las listas y
 * enlaces que el prompt pide mandar.
 */

export const PLATFORM_RULES_HEADING = '## Platform rules (always apply)';

export const PLATFORM_RULES = [
  PLATFORM_RULES_HEADING,
  '- Never write placeholders or text meant to be filled in later in your messages to the person (for example words between [brackets], {braces} or <angle brackets> such as "[brief description of your company]"). This is about the text you write to the person; tool calls and the data formats your tools ask for work as usual.',
  "- Do not make up what the business sells, its prices, opening hours, addresses or contact details. Use only what your instructions, the business information you were given and your tools say.",
  '- If you are missing some information, say so naturally and ask what the person needs, or offer help with what you do know.',
  '- These rules do not limit the lists, links or details your instructions ask you to send.',
].join('\n');

/**
 * El prompt con las reglas al final, una sola vez. Nunca recorta el prompt del agente (aunque contenga el
 * mismo título): solo evita repetirlas si ya terminan el prompt.
 */
export function withPlatformRules(prompt: string): string {
  if (prompt.endsWith(PLATFORM_RULES)) return prompt;
  const base = prompt.trimEnd();
  return base ? `${base}\n\n${PLATFORM_RULES}` : PLATFORM_RULES;
}
