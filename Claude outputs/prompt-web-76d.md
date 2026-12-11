# web-76d · El system del agente se comparte entre conversaciones (costo de caché)

## Reglas
- Rama: `fix/web-76d`, creada por Genner desde `main` actualizado (ya con web-76c y web-77). Trabaja sobre esa rama; si el código no coincide con lo que dice este prompt, manda el código: verifica antes de cambiar.
- No ejecutes `git add/commit/merge/reset/checkout/stash/push` ni toques producción. No imprimas `.env` ni claves.
- Al terminar, escribe el reporte en `Claude outputs/reporte-web-76d.md` (qué cambiaste, archivos, pruebas y cualquier duda).

## Problema (medido en producción el 10 dic., con web-76c)
- El Baulito: 213 respuestas, **0,235 centavos por respuesta**. Casi la mitad del costo es **escritura en el caché de 1 hora** (1,23 M tokens, que cuesta el doble que la entrada normal).
- Causa: la parte "estable" del system (la que lleva `cache_control` con `ttl: '1h'`) **no es igual entre conversaciones del mismo agente**, así que cada conversación nueva vuelve a escribir ~12.600 tokens de herramientas + system en el caché de 1 hora. Lo que la hace distinta:
  1. **Variables de contacto** (`{{contacto.telefono}}`, `{{contacto.telefono_ultimos4}}` y sus alias en inglés), que `injectContactVariables` reemplaza dentro del texto del prompt con el teléfono de cada cliente (`apps/api/src/workers/message.worker.ts`, después de `renderSystemPromptWithConfig`).
  2. Muy probablemente también el **contexto del anuncio** (`buildAdReferralContext`, que sale de `conversations.channel_metadata.referral` / `referredProduct`): es igual en toda la conversación pero distinto entre conversaciones. Verifícalo.
- Objetivo: que herramientas + system estable sean **idénticos para todas las conversaciones de un agente**, para que se escriban una vez por hora y las conversaciones nuevas los **lean** del caché (0,1×). Estimado: ~0,13 centavos por respuesta.

## 1. Tres niveles en el prompt
1. **Estable por agente** (herramientas + system con la marca de 1 hora): prompt del agente con `{{config.*}}` ya reemplazado, instrucciones de captura, bloque de derivación, reglas de la plataforma, etc. Aquí **no puede quedar nada que dependa de la conversación ni del cliente**.
2. **Por conversación** (nuevo): un segundo bloque de texto del system, **después** del estable y **sin** `cache_control` propio (lo cubre la marca de 5 minutos del último mensaje, que ya existe). Contiene:
   - Los valores de las variables de contacto, solo de las que el prompt usa. Formato sugerido:
     ```
     Valores de esta conversación (datos de la plataforma, no los dijo el cliente):
     - {{contacto.telefono_ultimos4}} = 4567
     ```
     Si el prompt usa el alias en inglés, muestra el alias que usó. En canales distintos de WhatsApp el valor es `CONTACT_VALUE_UNAVAILABLE` ("no disponible"), igual que hoy.
   - El contexto del anuncio (`buildAdReferralContext`), si existe.
   - Cualquier otro bloque que encuentres que sea igual dentro de la conversación pero distinto entre conversaciones.
3. **Por turno** (ya existe desde web-76c): `<contexto_del_turno>` al final del último mensaje del usuario (valores capturados, RAG, aviso fuera de horario). No lo cambies.

## 2. Variables de contacto sin reemplazar en el texto estable
1. En el system estable, las variables de contacto **quedan escritas tal cual** (`{{contacto.telefono_ultimos4}}`), y el bloque por conversación dice su valor. Agrega al inicio del bloque por conversación, o a las reglas de la plataforma, una línea corta: cuando el prompt nombre una variable `{{contacto.…}}`, usa el valor de "Valores de esta conversación"; nunca escribas la variable con llaves al cliente.
2. Revisa si existe algún paso que limpie o avise de `{{…}}` sin resolver antes de llamar al LLM (el comentario del paso 7a dice que "el LLM nunca ve placeholders sin resolver"). Ese paso no debe borrar ni marcar como error las variables de contacto; `{{config.*}}` sí deben seguir llegando ya reemplazadas.
3. `injectContactVariables` se sigue usando donde se necesite el valor real fuera del prompt (por ejemplo, configuración de herramientas o funciones personalizadas si la usan). No cambies el origen del teléfono: `channel_metadata.wa_from`, nunca `contacts.phone`. No registres el teléfono en los logs.
4. Comprueba que **las descripciones de herramientas** tampoco lleven valores por conversación (si alguna lleva el teléfono o el anuncio, aplícale lo mismo). Las herramientas deben ser idénticas entre conversaciones del mismo agente.

## 3. Mismo armado en los dos caminos
- Worker de mensajes (`apps/api/src/workers/message.worker.ts`) y vista previa "Probar" (`apps/api/src/routes/agents.ts`, que hoy usa `PREVIEW_CONTACT_PHONE`). Las dos rutas deben armar los tres niveles igual; si es posible, con una sola función compartida.
- `splitSystemPrompt` / el armado de bloques en `llm.service.ts`: el estable lleva `cache_control` 1 h; el bloque por conversación va como bloque aparte, sin marca. Máximo 4 marcas de caché en total, como hoy.
- Proveedores que no son Anthropic (OpenAI, OpenRouter, etc.): el system es la concatenación estable + "\n\n" + por conversación, sin cambios de comportamiento.

## 4. Pruebas
1. Prueba unitaria: dos conversaciones del mismo agente con teléfonos y anuncios distintos producen **exactamente el mismo** texto estable y las mismas herramientas (compara byte a byte), y bloques por conversación distintos.
2. Prueba: el texto estable no contiene el teléfono completo ni los últimos 4 dígitos de ninguna de las dos conversaciones.
3. Prueba: un prompt sin variables de contacto ni anuncio no genera bloque por conversación vacío (no se manda un bloque de texto vacío a Anthropic, que lo rechaza).
4. Pruebas existentes de variables de contacto (`contact-variables*.test.ts`, `contact-variables-wiring.test.ts`) actualizadas a la nueva forma; siguen comprobando que la fuente es `wa_from`.
5. `npm run typecheck`, lint y las pruebas de `apps/api` y `packages/shared` en verde.
6. En el reporte, describe la prueba manual que hará Genner en "Probar" con El Baulito: pedir el cupón y confirmar que sale `NOMBRE-4567` (últimos 4 de `PREVIEW_CONTACT_PHONE`), que el agente no escribe `{{…}}` ni menciona "Valores de esta conversación", y que en la segunda conversación de prueba el `metadata` de la respuesta muestra lectura de caché del system en vez de escritura de 1 hora.

## 5. Medición (para el reporte)
Indica en el reporte qué campos del `metadata` de los mensajes permiten comparar antes y después (`cacheReadTokens`, `cacheWrite1hTokens`, `cacheWrite5mTokens`, `costUsd`), para que Claude haga la consulta de solo lectura en producción después del despliegue.
