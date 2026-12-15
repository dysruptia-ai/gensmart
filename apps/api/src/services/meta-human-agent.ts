/**
 * web-91: interruptor de la etiqueta HUMAN_AGENT de Meta (Messenger e Instagram).
 * Apagado por defecto: Meta rechaza la etiqueta hasta que aprueba Human Agent en App Review.
 * Se lee en cada llamada para que las pruebas puedan cambiarlo.
 */
export function isMetaHumanAgentEnabled(): boolean {
  return process.env['META_HUMAN_AGENT_ENABLED'] === 'true';
}
