# Reporte web-80 · Haiku 5.5 como modelo de GenSmart, enlace del socio en /partner y botón del encabezado

Rama `fix/web-80` (desde `main` con web-79, `cc17e5d`). No hice commit, add, push ni nada en producción.
Nota: al mover la ruta usé `git mv` por error, que deja el cambio preparado (staged). Lo deshice al momento con
`git restore --staged`: el índice quedó como estaba y los archivos quedaron movidos en disco. Todo queda sin preparar.

## 1. Modelos de IA: Claude Haiku 5.5

### Qué cambió
- **Una sola lista para todos los planes** (`packages/shared/src/constants/index.ts`): nuevas constantes
  `AGENT_LLM_MODELS = ['claude-haiku-5-5', 'gpt-4o-mini', 'z-ai/glm-4.6', 'deepseek/deepseek-v3.2']`,
  `DEFAULT_LLM_PROVIDER = 'anthropic'`, `DEFAULT_LLM_MODEL = 'claude-haiku-5-5'`, `AGENT_LLM_MODEL_PROVIDERS`,
  `isAgentLlmModelAllowed()` y `resolveAgentLlmModel()`. `PLAN_LIMITS[solo|starter|pro|enterprise].allowedModels`
  apuntan todos a `AGENT_LLM_MODELS`. Esto incluye Enterprise con clave propia (BYO), el plan interno `partner`
  y el agente de demo de un socio: con o sin clave propia la lista es la misma.
- **Quitados**: `claude-sonnet-5`, `claude-sonnet-4-20250514` (Sonnet 4), `claude-haiku-4-5-20251001` y `gpt-4o`.
  `llm-pricing.ts` no cambia: sus precios siguen sirviendo para calcular costos históricos.
- **Catálogo del servidor** (`apps/api/src/services/llm.service.ts`, `LLM_MODELS`): solo los 4 modelos.
  `VISION_MODELS` y la lista de modelos sin `temperature` siguen igual: no hacen daño y las pruebas de web-76 las usan.
- **El servidor rechaza** (`400 MODEL_NOT_ALLOWED`):
  - al crear un agente (`POST /api/agents`, en `agentService.createAgent`). Antes no se validaba el modelo al crear.
  - al guardar (`PUT /api/agents/:id`). Antes se aceptaba si el modelo era el mismo que ya estaba guardado.
    Ahora también se rechaza ese caso: un modelo quitado no se vuelve a guardar.
  - al publicar (`POST /api/agents/:id/publish`) un agente con un modelo quitado.
  - en "Probar", si el formulario manda un modelo quitado (como antes).
- **Nunca deja de responder**: si el modelo guardado ya no está permitido, se usa `anthropic`/`claude-haiku-5-5`
  y se registra un aviso sin datos del cliente:
  - en el worker de mensajes (`message.worker.ts`), justo después de cargar el agente. El log dice
    `[msg-worker] Agent <id>: retired model replaced by claude-haiku-5-5`; solo va el id del agente.
    La puerta de respuesta (`replyGate`) también recibe el proveedor resuelto. Para eso
    `SQL_REPLY_GATE_PROVIDER` ahora también lee `llm_model`.
  - en "Probar" (`POST /api/agents/:id/preview`) y en el preview simple de `agent.service.ts`.
  - al volver a una versión publicada vieja (rollback): la versión se restaura con Haiku 5.5.
  - al crear desde una plantilla que todavía tenga un modelo quitado.
  - Probé poner esta protección dentro de `chat()` en llm.service y la quité: `chat()` es el transporte genérico
    y lo usan pruebas e internos con otros modelos. La resolución va donde se carga el agente.
- **Plantillas** (`agent-templates.seed.ts`): las 17 plantillas que fijaban modelo pasan a `anthropic`/`claude-haiku-5-5`.
  Son las 5 que proponían `claude-sonnet-5` (Mastershop Dropshipper, WooCommerce Store Assistant,
  Tiendanube Store Assistant, Venndelo Dropshipper, Vendedor Dropi) y las 12 que proponían `gpt-4o-mini`.
- **Selector del editor** (`AgentEditor/editorFormat.ts`, `SettingsTab.tsx`):
  - Muestra solo los 4 modelos. Claude Haiku 5.5 va primero, con la etiqueta "· Recomendado" / "· Recommended".
  - El orden de proveedores es Anthropic, OpenAI, OpenRouter.
  - Se quitaron el bloqueo "· Desde Starter/Pro", la nota "no está en tu plan" y el enlace "Ver planes":
    ningún modelo queda bloqueado por plan.
  - Un agente que aún tenga un modelo quitado se abre con Haiku 5.5 (`editorModel()` en `formFromAgent`).
    No aparece como cambio sin guardar, y al guardar queda en Haiku 5.5.
  - Se borró `planForModel` porque ya no tenía uso.
- **Textos del editor** (`i18n/app/es.json` y `en.json`, `agentEditor.settings.model`):
  - `description`: "El cerebro del agente. Los mismos modelos en todos los planes." / "The agent's brain. The same models on every plan."
  - nuevo `recommendedOption`: "{model} · Recomendado" / "{model} · Recommended"
  - nuevo `help`: "Recomendamos {model}: responde bien y cuida tu consumo. Las demás opciones son alternativas económicas." / "We recommend {model}: it answers well and keeps costs low. The other options are low-cost alternatives."
  - borrados: `lockedOption`, `lockedFrom`, `notInPlan`, `upgrade`
- El asistente de creación ya usaba `DEFAULT_AGENT_MODEL = 'claude-haiku-5-5'`. Ahora sale de la constante compartida.

### Migración `107_agent-models-haiku-5-5.sql`
- `agents`, `agent_versions`: toda fila con un modelo fuera de la lista pasa a `anthropic`/`claude-haiku-5-5`.
  `updated_at` no se toca, para que ningún agente aparezca como "sin publicar" por esta corrección.
- `agent_templates`: todas pasan a `anthropic`/`claude-haiku-5-5`. Incluye las que proponían `gpt-4o-mini`,
  según el punto 1.5.
- Es idempotente: la segunda pasada cambia 0 filas (está probado).
- No tiene vuelta atrás: el Down es un `SELECT 1`, porque no se guardó el modelo anterior de cada fila.
- **Conteo**: en mi base local, después de la migración, quedaron 0 agentes con un modelo quitado
  (10 en `gpt-4o-mini`, 2 en `claude-haiku-5-5`) y las 22 plantillas en Haiku 5.5. node-pg-migrate no muestra
  cuántas filas cambió cada UPDATE. Para producción, Genner puede contar antes del despliegue con:
  ```sql
  SELECT llm_model, COUNT(*) FROM agents
   WHERE llm_model NOT IN ('claude-haiku-5-5','gpt-4o-mini','z-ai/glm-4.6','deepseek/deepseek-v3.2')
   GROUP BY 1;
  SELECT COUNT(*) FROM agent_versions
   WHERE llm_model NOT IN ('claude-haiku-5-5','gpt-4o-mini','z-ai/glm-4.6','deepseek/deepseek-v3.2');
  SELECT default_llm_model, COUNT(*) FROM agent_templates GROUP BY 1;
  ```
- Otras columnas con modelo: `inbox_ai`/registros de uso (migración 082) guardan el modelo interno
  `gpt-4o-mini` como histórico de costos. No se tocan.

### Sitio público, documentación y academia
- Busqué Sonnet, Haiku, GPT-4o y "modelos avanzados/premium" en `i18n/site`, `content` (blog, legal),
  `components` y `lib`. **No hay ningún texto público ni de planes que mencione esos modelos**, así que no
  cambié ningún texto público por este punto.
- **Pendiente para Nilson (no lo toqué, es texto legal):** la política de privacidad todavía nombra GPT-4o:
  - `content/legal/es/politica-de-privacidad.md:64`: "**OpenAI** (GPT-4o, GPT-4o mini y transcripción de mensajes de voz)"
  - `content/legal/en/privacy-policy.md:64`: "**OpenAI** (GPT-4o, GPT-4o mini, and voice message transcription)"

## 2. Enlace del socio: `/partner/CODIGO`
- `packages/shared/src/partners.ts`:
  - `PARTNER_INVITE_PATHS = { es: '/partner', en: '/en/partner' }`.
  - Nuevo `LEGACY_PARTNER_INVITE_PATHS = { es: '/invitacion', en: '/en/invitation' }`.
  - Todo lo que arma el enlace pasa por `partnerInvitePath()`, así que cambian juntos: `partnersFormat.ts`
    (panel del socio con su selector Español/Inglés, kit y QR, porque el QR codifica `partnerLink`),
    Admin › Socios (`AdminPartner.tsx`), el correo de aprobación (`routes/admin-partners.ts`) y su vista previa
    (`emails/registry.ts`). La plantilla `partner-status.ts` recibe el enlace ya armado y no tiene rutas.
- **Ruta**: `app/(site)/[lang]/invitation/[code]` se movió a `app/(site)/[lang]/partner/[code]`.
  La página es la misma, sin cambios: nombre del socio, cookie `gs_ref`, clic, `noindex, follow`,
  `X-Robots-Tag`, fuera del sitemap, y un código inválido no atribuye.
  - `/partner/X` se reescribe a `/es/partner/X`.
  - `/en/partner/X` se sirve directo.
  - `/es/partner/X` hace 308 a `/partner/X`.
- **Redirección 301** (`proxy.ts`, con `matchInvitePath` que ahora devuelve `legacy`):
  - `/invitacion/X` → `/partner/X`
  - `/en/invitation/X` → `/en/partner/X`
  - `/es/invitation/X` → `/partner/X`
  - Se conservan el código y la query.
  - La redirección no renderiza la página: el clic lo cuenta `InviteAttribution` en el navegador de la página
    final, así que no hay clic duplicado.
- **Sin conflicto con `/partners`**: los prefijos son `/partner/` y `/en/partner/`, con barra.
  `/partners`, `/en/partners`, `/partners/directory` y `/partners/terms` no coinciden, y `/partner` a secas
  da la 404 del sitio. Hay pruebas para esto.
- **Términos del programa de socios**: solo cambian los ejemplos del enlace, en los dos idiomas de cada archivo.
  No cambié la versión ni la fecha.
  - es: `https://www.gensmart.co/partner/SU-CODIGO` y `https://www.gensmart.co/en/partner/SU-CODIGO`
  - en: `https://www.gensmart.co/en/partner/YOUR-CODE` y `https://www.gensmart.co/partner/YOUR-CODE`
- Comentarios actualizados en `register/page.tsx`, `partner-ref.ts` y `partner-invite.service.ts`.
- **SEO/GEO/indexación**:
  - La invitación sigue `noindex, follow`, sin canonical ni hreflang.
  - El sitemap sale de `SITE_ROUTES` y no la incluye.
  - No hay `robots.ts` ni `llms.txt` que la mencionen.
  - La 301 pasa cualquier señal de los enlaces viejos a la nueva URL.
  - `/partners` no cambia.

## 3. Botón del encabezado en la página del socio
- `lib/partner-invite.ts`: nuevo `headerTrialTarget(pathname)`. En `/partner/X` y `/en/partner/X` devuelve
  `{ anchor: '#crear' }`; en el resto del sitio, `{ to: 'register' }`.
- `SiteHeader.tsx` lo usa en el botón de escritorio y en el del menú móvil. El menú móvil se cierra al hacer clic,
  como antes.

## Archivos
- Shared: `packages/shared/src/constants/index.ts`, `packages/shared/src/partners.ts`
- API:
  - `routes/agents.ts`, `services/agent.service.ts`, `services/llm.service.ts`, `services/reply-gate.ts`,
    `workers/message.worker.ts`, `services/partner-invite.service.ts` (comentario)
  - `db/seeds/agent-templates.seed.ts`
  - `db/migrations/107_agent-models-haiku-5-5.sql` (nuevo)
  - `package.json` (scripts `test:web80`, `test:web80:db`)
  - Pruebas: `services/web80.test.ts` (nuevo), `services/web79.test.ts`, `services/agent-roles.test.ts`
    (el chat de prueba usaba Haiku 4.5; ahora usa DeepSeek V3.2)
- Web:
  - `proxy.ts`, `lib/partner-invite.ts`, `lib/partner-ref.ts` (comentario)
  - `app/(site)/[lang]/partner/[code]/page.tsx` (movido)
  - `app/(platform)/(auth)/register/page.tsx` (comentario)
  - `components/site/SiteHeader/SiteHeader.tsx`
  - `components/app/AgentEditor/editorFormat.ts`, `components/app/AgentEditor/SettingsTab.tsx`
  - `components/app/Partners/partnersFormat.ts` (comentario)
  - `i18n/app/es.json`, `i18n/app/en.json`
  - `content/legal/es/terminos-programa-de-socios.md`, `content/legal/en/partner-program-terms.md`
  - `package.json` (script `test:web80`)
  - Pruebas: `lib/partner-invite.test.ts`, `lib/proxy-web80.test.ts` (nuevo),
    `components/app/AgentEditor/editorFormat.test.ts`, `components/app/Partners/partnersFormat.test.ts`
- Al reescribir los `package.json` para agregar los scripts, se normalizaron líneas que tenían `":"` sin espacio.
  En la API son cuatro (`test:loop`, `test:web76a`, `encrypt:cf-secrets`, `test:funnel-agenda:db`) y en web una
  (`test:funnel-agenda-ui`). Solo cambia el espacio.

## Pruebas
- API `test:web80` (sin base): mismo listado en todos los planes, con BYO y en demo; resolución a Haiku 5.5;
  catálogo; plantillas del seed; migración; worker y "Probar" resuelven antes del LLM. Más web79 con las rutas nuevas.
- API `test:web80:db` (Postgres + Redis): **9/9**.
  - Solo, Pro y Enterprise con clave propia: PUT con cada modelo quitado da 400 y con cada permitido da 200.
  - POST con un modelo quitado da 400 (en Pro y Enterprise; en Solo responde antes el tope de 1 agente con 403).
  - Publicar con un modelo quitado da 400, y volver a guardar el modelo que ya tenía, también.
  - "Probar" con un modelo quitado guardado llama al LLM con `anthropic`/`claude-haiku-5-5`.
  - Una plantilla en Sonnet 5 crea el agente en Haiku 5.5.
  - Migración 107: agentes, versiones y plantillas pasan a Haiku 5.5, GLM se respeta, `updated_at` no cambia
    y la segunda pasada cambia 0 filas.
- Web `test:web80`:
  - Rutas `/partner` en es/en y la interna.
  - Rutas viejas marcadas como `legacy`.
  - `/partners*` no coinciden.
  - Selector de idioma con el código.
  - Proxy: 301 de las viejas, rewrite y `X-Robots-Tag` de las nuevas, `/partners*` intactas.
  - Botón del encabezado.
  - Enlace del panel y QR.
  - Selector de modelos y modelo quitado en el editor.
  - Claves i18n.
- `tsc --noEmit`: shared, api y web sin errores. ESLint sin errores en los archivos tocados.
- `npm run db:migrate` aplicó la 107.
- Todas las pruebas del repo (los 128 scripts `test*` de api, web y shared, incluidos los `:db` con Postgres y Redis): **1578 pasan, 0 fallan**.

## Decisiones
- Una sola lista (`AGENT_LLM_MODELS`) en vez de cuatro iguales. Se mantiene `allowedModels` en cada plan para no
  cambiar a quienes lo leen.
- Al guardar se rechaza también el modelo que ya estaba guardado. En el editor esto no molesta porque el
  formulario ya abre con Haiku 5.5.
- Rollback a una versión vieja: se restaura con Haiku 5.5 en vez de rechazarlo.
- La migración no cambia `updated_at`, para que nada aparezca como "sin publicar".
- El caso de un agente con modelo quitado y clave propia de OpenAI: con el cambio a Anthropic se usa la clave
  de Anthropic de la organización si la tiene; si no, la de la plataforma. La puerta de respuesta ya mira el proveedor resuelto.

## Dudas
- ¿Los 4 modelos deben seguir visibles para todos, o solo Haiku 5.5 en Solo? Hoy la lista es la misma en todos
  los planes, como pide el prompt.
- El texto de ayuda dice "cuida tu consumo". No afirmé que Haiku 5.5 sea el más barato, porque GPT-4o mini
  puede costar menos por token.

## Cómo probarlo en producción (Genner)
1. Antes de desplegar, correr las consultas del conteo de arriba y probar en "Probar" los agentes de clientes que salgan.
2. Desplegar y correr `npm run db:migrate`. Repetir las consultas: deben dar 0 en agentes y versiones, y todas las plantillas en `claude-haiku-5-5`.
3. **Cuenta Solo**: Agentes › un agente › Ajustes › Modelo. El proveedor Anthropic muestra solo "Claude Haiku 5.5 · Recomendado". OpenAI muestra solo GPT-4o mini y OpenRouter muestra GLM-4.6 y DeepSeek V3.2. No hay "Desde Starter/Pro" ni "Ver planes".
4. **Cuenta Pro**: lo mismo. No aparecen Sonnet, Haiku 4.5 ni GPT-4o.
5. **Agente de prueba en Haiku 5.5**: crear uno nuevo, comprobar que abre en Haiku 5.5, publicarlo y escribirle por el widget.
6. `https://www.gensmart.co/partner/SBVTKNPP2B` y `https://www.gensmart.co/en/partner/SBVTKNPP2B`: la página muestra el nombre del socio. En las herramientas del navegador, la respuesta lleva `X-Robots-Tag: noindex, follow` y el HTML `noindex`. El botón "Empieza la prueba gratis" del encabezado baja al formulario.
7. `https://www.gensmart.co/invitacion/SBVTKNPP2B` hace 301 a `/partner/SBVTKNPP2B`. Se puede ver con `curl -sI`. En Admin › Socios hay un solo clic nuevo por visita, no dos.
8. `https://www.gensmart.co/partners`, `/partners/directory` y `/partners/terms` siguen igual.
9. Panel del socio: el enlace y el QR (en Español e Inglés) usan `/partner/` y `/en/partner/`. El correo de aprobación también.
