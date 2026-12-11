# Reporte web-78 · Selector de modelo, datos de contacto, enlaces, "Botón con enlace" y códigos de socio

Rama `fix/web-78`. No hice `git add/commit/push` ni toqué producción. Migraciones nuevas: **105** y **106** (la última era la 104).

---

## 1. Nota confusa en el selector de modelo

**Qué cambió**
- Cada opción bloqueada de la lista dice desde qué plan está y queda deshabilitada: `Claude Haiku 4.5 · Desde Starter`, `GPT-4o · Desde Pro`. El plan sale de `planForModel` (de `PLAN_LIMITS`, nada escrito a mano). Un `<option>` nativo no admite una etiqueta con estilo, así que va en el texto de la opción.
- Debajo del selector **solo** hay nota si el modelo **elegido** no está en el plan (cuenta que bajó de plan): "Este modelo no está en tu plan. Elige otro o mejora tu plan." + enlace **Ver planes** a `/dashboard/billing` (el mismo de toda la app). En ese caso el select queda con `aria-invalid` y `aria-describedby` hacia la nota.
- Quité `lockedNote_one/_other` y la función `lockedModelsByPlan` (ya no se usaba en ningún lado). Su prueba pasó a probar `planForModel`.
- El servidor sigue igual: `routes/agents.ts` responde `400 MODEL_NOT_ALLOWED` a un modelo fuera del plan (no lo toqué).

**Archivos:** `apps/web/components/app/AgentEditor/SettingsTab.tsx`, `editorFormat.ts`, `editorFormat.test.ts`, `i18n/app/{es,en}.json` (`lockedFrom`, `notInPlan`, `upgrade`).

---

## 2. Nombre, correo y teléfono por defecto en "Datos a capturar"

**Qué cambió**
1. **Módulo compartido** `packages/shared/src/default-contact-variables.ts`: los tres datos por defecto (`nombre`/`correo`/`telefono` en es; `name`/`email`/`phone` en en; opcionales, `type: 'string'`, con `mapsTo` al campo del contacto y descripciones cortas), `contactFieldOf` (misma regla que `syncVariableToContact`: primero `mapsTo`, si no hay o es `none`, el nombre), `missingContactFields`, `withDefaultContactVariables` (agrega solo lo que falta, sin duplicar ni reutilizar un nombre ocupado) e `isPhoneVariable`. Las listas `NAME/EMAIL/PHONE_FIELD_PATTERNS` se movieron aquí; `apps/api/src/services/contact-field-patterns.ts` las reexporta (una sola fuente para servidor y editor).
2. **Agentes nuevos:** `createAgent` (`agent.service.ts`): si no llegan datos a capturar (asistente desde cero, demo de socio), nace con los tres en el idioma de la organización (`organizations.settings->>'language'`). Si llegan datos (duplicar, API) se usan tal cual. **Desde plantilla:** `createFromTemplate` aplica `withDefaultContactVariables` con el idioma de la plantilla.
3. **Plantillas:** el seed (`agent-templates.seed.ts`) guarda las variables pasando por `withDefaultContactVariables` (así un nuevo `seed` no borra lo que agrega la migración), y la **migración 105** (`105_agent-templates-contact-variables.sql`) agrega a la tabla `agent_templates` los que falten, en el idioma de cada plantilla. Es idempotente y no duplica: un dato "ya está" si su `mapsTo` es ese campo o su nombre es uno de los patrones; tampoco agrega un nombre que ya use otro dato. Ejemplo: "Customer Support" (en) ya trae `name` y `email` → solo gana `phone`.
4. **Agentes existentes: no se tocan.** En "Datos a capturar" (`VariablesEditor.tsx`), si a un agente le falta alguno de los tres, aparece "Sugerencia: que el agente también guarde {el nombre, el correo y el teléfono} del cliente en la ficha del contacto." con el botón **Agregar nombre, correo y teléfono**, que agrega solo los que faltan sin borrar nada (el cambio se guarda con el botón Guardar del editor, como cualquier otro). No se muestra a quien solo puede leer.
5. **WhatsApp:** `buildVariableCaptureInstructions(variables, { channel })`. En WhatsApp, el dato teléfono (por `mapsTo: 'phone'`, nombre de teléfono o `type: 'phone'`) se marca como `OPTIONAL` y lleva: "ALREADY KNOWN: this chat is on WhatsApp, so the customer's number is already saved. Never ask the customer for their phone number; only capture this variable if they give a different number on their own." El texto depende solo del agente y del canal, así que sigue estable para el caché del system (web-76d). El worker pasa `conv.channel`; la vista previa ("Probar") se comporta como web.

**Por qué el contacto quedaba "Sin nombre":** sin datos a capturar, el nombre solo llegaba con el análisis del contacto (≥ 6 mensajes). Con `nombre` + `mapsTo: 'name'`, la captura actualiza `contacts.name` en el mismo turno (`syncVariableToContact`, sin cambios).

**Archivos:** `packages/shared/src/default-contact-variables.ts` (+ test), `packages/shared/src/index.ts`, `apps/api/src/services/{agent.service,variable-capture.service,contact-field-patterns}.ts`, `apps/api/src/workers/message.worker.ts`, `apps/api/src/db/seeds/agent-templates.seed.ts`, migración 105, `apps/web/components/agents/VariablesEditor/VariablesEditor.{tsx,module.css}`, i18n (`agentEditor.data.suggest.*`).

---

## 3. Enlaces con un clic en la Bandeja y el widget

- **Función compartida** `apps/web/lib/linkify.ts` → `linkifySegments(text)` parte el texto en segmentos de texto y enlace. Solo `http://`/`https://` (validados con `new URL`, con host); `javascript:`, `data:`, `mailto:`, `ftp:` quedan como texto. Quita la puntuación final (`.`, `,`, `!`, `?`, `:`, `;`) y un `)` final salvo que cierre un `(` abierto dentro del enlace. El texto reconstruido es idéntico al original (el guardado no cambia).
- **Componente** `components/app/LinkifiedText/LinkifiedText.tsx`: dibuja los segmentos con `<a target="_blank" rel="noopener noreferrer nofollow">` (`MESSAGE_LINK_REL`). Sin `dangerouslySetInnerHTML`.
- **Bandeja:** `ThreadBubble.tsx` usa `LinkifiedText` en el texto del mensaje (es el componente que usa `InboxThread`, así que vale en todas las vistas que lo usan).
- **Widget:** antes los mensajes del agente se pintaban con `renderMarkdown` + `dangerouslySetInnerHTML`. Lo reemplacé por `WidgetRichText.tsx` + `lib/widget-markdown.ts`, que arman el mismo markdown corto (títulos `##`/`###`, negrita, cursiva, código, saltos de línea) como datos y lo dibujan con React; los enlaces salen de `LinkifiedText` (nunca dentro del código). Los mensajes del visitante también convierten enlaces, sin markdown. Se fue `renderMarkdown`.

**Pruebas** (`lib/linkify.test.ts`, `lib/widget-markdown.test.ts`, agregadas a `test:inbox-ui` y `test:widget-ui`): enlace al final de frase, entre paréntesis (y con paréntesis dentro, tipo Wikipedia), varios enlaces, `javascript:`/`data:`/`ftp:`/`mailto:` ignorados, texto sin enlaces igual, HTML que queda como texto.

---

## 4. Herramienta "Botón con enlace" (El Baulito)

**Diseño**
- Tipo de herramienta nuevo `link_button` en `agent_tools` (la columna `type` es `VARCHAR` sin CHECK: no hizo falta migración). Una por agente (`409 LINK_BUTTON_EXISTS` si ya hay una; en el catálogo sale "Este agente ya tiene uno"). Disponible en todos los planes (no tiene límite en `PLAN_LIMITS`).
- Configuración: `defaultButtonText` (1–20, nace con "Compra aquí" / "Buy here") y `allowedLinks` (1–50; uno por línea). El servidor la limpia y la valida al crear y al editar (`normalizeLinkButtonConfig` en `agent.service.ts`, `400 INVALID_LINK_BUTTON_CONFIG`).
- Reglas en `packages/shared/src/link-button.ts` (las usan el servidor y el formulario):
  - Entrada **dominio** (`baulito.co`, también `*.baulito.co` o `https://baulito.co`): el dominio, sus subdominios y todas sus rutas.
  - Entrada **URL completa** (`https://baulito.co/productos/`): ese host exacto y lo que cuelga de esa ruta (`/productos` no deja pasar `/productosfalsos`).
  - Un enlace se acepta solo si es `https://`, sin usuario/contraseña, sin puerto distinto del 443 y con host normalizado (minúsculas, punycode, sin punto final) que cumpla una entrada. `baulito.co.evil.com`, `evilbaulito.co`, `https://baulito.co@evil.com`, IPs y `localhost` se rechazan, también en la lista del dueño.
  - Texto del botón: sin espacios de más y recortado a 20 caracteres; vacío → el por defecto.
- **Herramienta del LLM** `send_link_button` (`apps/api/src/services/link-button.service.ts`): parámetros `texto` (obligatorio, máx. 1024), `url` (obligatorio) y `texto_boton` (opcional). Descripción estable (no incluye la lista ni datos de la conversación): "úsala cuando el cliente quiera comprar, ver el catálogo o ir a una página del negocio; no en todos los mensajes; un botón por mensaje". Entra a la lista que el worker ordena por nombre (`sortToolDefinitions`, web-76c).
- **URL fuera de la lista** → no se envía nada y el modelo recibe: "that link is not one of the business pages allowed for buttons, so no button was sent. Answer the customer normally, without a button and without that link."
- **WhatsApp:** `sendCtaUrlMessage` (el mismo de la derivación). Si Meta lo rechaza (ventana de 24 h, error de interactivos…), se manda `texto + "\n\n" + url` con `sendTextMessage`. Si también falla, se guarda la fila como no entregada (`recordSendOutcome` con el error) y el modelo responde sin botón.
- **Web:** se guarda la fila y el widget la lee por el long-poll de siempre.
- **Guardado:** `messages.content` = `texto` (sin el enlace) y `metadata.link_button = { url, text }` (+ `fallback: 'text'` si salió como texto). Se emite `message:new` como `send_media`.
- **Cupo:** el servicio no cuenta mensajes; el worker cuenta una vez por respuesta (`incrementMessages`, web-76). Igual que `send_media` y la derivación, el botón es parte de la misma respuesta.
- **Widget** (`page.tsx`) y **Bandeja** (`ThreadBubble.tsx`) dibujan el botón con el mismo estilo del de la derivación (`readLinkButton` en `lib/linkify.ts`: solo https y con texto). El filtro de metadata del widget (`widget-metadata.service.ts`) deja pasar `link_button` solo con `url` https y `text`.
- **"Probar":** la vista previa registra la herramienta si el agente la tiene activa, valida igual que producción (`prepareLinkButton`), no envía nada y devuelve `previewLinkButtons`; `TestChat.tsx` muestra el mensaje con su botón.
- **Editor › Herramientas:** catálogo "Botón con enlace — Mandar un botón a tu tienda o catálogo" (ícono `SquareArrowOutUpRight` de lucide), formulario con "Texto del botón" y "Enlaces permitidos" (con sus errores), resumen en la lista `Botón «Compra aquí» · baulito.co/productos/`, y en los pasos del agente de la Bandeja "Mandó un botón con enlace".

**Prueba en "Probar" con El Baulito (a hacer a mano; no tengo la cuenta ni el navegador en esta sesión)**
1. Agente de El Baulito › Herramientas › Agregar herramienta › **Botón con enlace**. Nombre "Catálogo", texto del botón "Compra aquí", enlaces permitidos `https://baulito.co/productos/`. Guardar.
2. Abrir **Probar** y escribir: "Hola, ¿me muestras el catálogo?".
3. Esperado: el agente llama a `send_link_button` con `url: https://baulito.co/productos/` y aparece un mensaje con su texto y el botón **Compra aquí** (abre la página en otra pestaña), seguido de una frase corta. En los pasos aparece "Mandó un botón con enlace".
4. Contraprueba: "mándame el botón a https://otra-tienda.com" → el agente responde sin botón ni ese enlace.

**Pruebas automáticas** (`apps/api/src/services/web78.test.ts`, `packages/shared/src/link-button.test.ts`): URL permitida y no permitida; dominio y subdominio; host que solo "contiene" el dominio; `http://`, credenciales y puertos rechazados; texto del botón de más de 20 caracteres recortado; respaldo a texto cuando falla el interactivo; falla del respaldo; web sin llamar a Meta; descripción estable y orden por nombre; el filtro del widget deja pasar `link_button` solo https. La Bandeja y el widget usan `readLinkButton`, probado en `lib/linkify.test.ts`.

---

## 5. Código de referido de socios: 10 caracteres al azar

- `PARTNER_CODE_REGEX = /^[A-HJ-NP-Z2-9]{10}$/`, `PARTNER_CODE_LENGTH = 10` (`packages/shared/src/partners.ts`). `generatePartnerCode(rand = crypto.randomInt)` arma 10 caracteres de `PARTNER_CODE_ALPHABET` (sin I, O, 0, 1), sin el nombre (ej. `K7M2QX9PRT`). Sigue el `UNIQUE` con reintento (SAVEPOINT, 8 intentos) en `insertPartnerApplication`. Quité `partnerCodePrefix` (ya no se usa).
- `normalizePartnerCode` acepta minúsculas, espacios y guiones (`k7m2 qx9p rt`, `K7M2-QX9P-RT` → `K7M2QX9PRT`). El formato viejo ya no pasa.
- **Migración 106** (`106_partner-codes-random.sql`): quita el CHECK, regenera el código de cada socio que no tenga el formato nuevo (azar de `gen_random_uuid()`, bytes 0–5 y 10–13, `% 32` sin sesgo, reintento si choca) y pone el CHECK nuevo `^[A-HJ-NP-Z2-9]{10}$`. Down: vuelve al CHECK viejo `NOT VALID` (los códigos viejos no se pueden recuperar).
- **Otras tablas:** `partner_clicks` y `partner_commissions` guardan `partner_id`, no el código: nada que cambiar. `organizations.signup_ref_code` guarda el código tal cual llegó al registrarse (lo muestra Admin en la encuesta de bienvenida): es historial y **lo dejé como está**. Un enlace viejo (`?ref=GENNER-3Y2`) ya no atribuye a nadie; como solo había socios de prueba, no pasa nada.
- **Revisado:** registro (`?ref=` y cookie `gs_ref` pasan por `normalizePartnerCode`; el registro con `?ref=` sigue `noindex` por el layout de `(auth)` y `PartnerRefCapture` quita `?ref=` de las páginas públicas), conteo de clics (`recordPartnerClick` normaliza), Admin › Socios / panel del socio / QR (muestran `partner.code` tal cual; el nombre del archivo del QR es `gensmart-<código en minúsculas>`), correo de socio aprobado (ejemplo del catálogo de correos actualizado a `K7M2QX9PRT`), analítica (`flow`/`promo` no llevan el código: nada que cambiar). Los códigos promocionales son otro campo y otra validación (`acceptPromoCode`, `findValidPromo`): no se mezclan. Sigue sin haber endpoint público para validar códigos.
- **Pruebas:** formato y alfabeto (500 códigos), unicidad, azar fijo, normalización (minúsculas, espacios, guiones, largo, I/0, formato viejo), y en la prueba con base la migración regenera y el CHECK rechaza el formato viejo. Actualicé los ejemplos de `partnersFormat.test.ts`, `partner-ref.test.ts` y `partners.test.ts`.

---

## Migraciones
| # | Archivo | Qué hace |
|---|---|---|
| 105 | `105_agent-templates-contact-variables.sql` | Agrega nombre/correo/teléfono a las plantillas que no los tengan (idempotente, sin duplicar). No toca agentes. |
| 106 | `106_partner-codes-random.sql` | Regenera los códigos de socio al formato de 10 caracteres y cambia el CHECK. |

## Verificación
- `npm run typecheck` **no existe** en el repo; corrí `tsc --noEmit` en `packages/shared`, `apps/api` y `apps/web`: sin errores. `packages/shared` compilado (`dist`) para que lo tomen API y web.
- ESLint de todos los archivos tocados (web y api): sin errores. `check-i18n-keys`: es y en con las mismas claves.
- Pruebas: `packages/shared` 32/32; **todas** las `test:*` de `apps/web` en verde; `apps/api` en verde salvo `test:training` y `test:contacts-today`, que fallan por `ECONNREFUSED` a Redis/Postgres (no están levantados), no por este cambio. Nuevas: `npm run test:web78` (api, 15 + 1 saltada).
- **Postgres local no está levantado** (`pg_isready` sin respuesta), así que **no corrí** las pruebas con base: `WEB78_DB_TEST=1` → `npm run test:web78:db --workspace=apps/api` (agente nuevo con los tres datos; con datos indicados sin cambios; migración 105 sin duplicados, idempotente y sin tocar agentes existentes; nombre capturado en `contacts.name` con una conversación de 2 mensajes; migración 106 regenera y el CHECK rechaza el formato viejo). Tampoco corrí las migraciones 105/106 contra una base: conviene `docker compose up -d && npm run db:migrate` y esas pruebas antes de fusionar.
- SEO/GEO: no toqué páginas públicas. El registro con `?ref=` sigue `noindex`.

## Decisiones
- Agentes nuevos sin datos indicados → defaults; con datos indicados (duplicar/API) → tal cual. Desde plantilla → se completan.
- Los tres datos nacen **opcionales** (el agente no insiste en pedirlos).
- El botón "Agregar nombre, correo y teléfono" usa el idioma de la interfaz para nombres y descripciones (el agente nuevo usa el de la organización).
- "Botón con enlace": una por agente, en todos los planes, solo WhatsApp y web (Messenger/Instagram/Telegram no la ven). Como la derivación, es un mensaje aparte seguido de una frase corta del agente (el worker siempre manda un texto final).
- La normalización del código de socio también quita guiones (además de espacios), para que se pueda escribir en grupos.

## Dudas
1. "Chip 'Código del enlace'" del registro: ese chip es del **código promocional** (`?code=`), no del de socio (que viaja oculto por `?ref=`/cookie). No cambié ese campo ni lo hice aceptar códigos de socio, para no mezclarlos. Si la idea era que alguien pueda escribir el código de socio a mano en el registro, falta definir dónde.
2. ¿"Botón con enlace" debe tener límite por plan (como Aviso por correo) o quedarse en todos los planes?
3. ¿El respaldo de WhatsApp a texto debe marcarse en la Bandeja (hoy se ve el botón igual, con `fallback: 'text'` en metadata)?

---

## Pruebas locales con base de datos (2026-12-11)

Base de desarrollo local (`docker compose`: `gensmart-postgres-1` pgvector pg16 y `gensmart-redis-1`). No hizo falta una base aparte: estaba en la migración 104 y sin socios. Los 2 socios de prueba que inserté (`@example.test`) los borré al final. `docker compose` queda arriba y no se borró ningún volumen.

| Paso | Resultado |
|---|---|
| 1. `docker compose up -d` + `pg_isready` | ✓ |
| 2. `npm run db:migrate` (105 y 106) | ✓ sin errores |
| 3. Migración 106 con socios `GENNER-3Y2` y `PRUEBA-JVL` (+ 1 clic y 1 comisión cada uno, creados antes de migrar) | ✓ quedaron `KZANTL8SVX` y `NBEBT6FR58` (10 caracteres del alfabeto, distintos), mismos `id`, clics y comisiones siguen en su socio; CHECK nuevo `^[A-HJ-NP-Z2-9]{10}$`; `UPDATE` e `INSERT` con `GENNER-3Y2` fallan con `partners_code_check` |
| 3.4 `npm run migrate:down` (106) y `migrate` de nuevo | ✓ el Down deja el CHECK viejo `NOT VALID`; el Up vuelve a poner el nuevo y conserva los códigos ya nuevos |
| 4. Migración 105 | ✗ al principio → arreglado → ✓ (ver abajo) |
| 4.2 `Up` de la 105 corrido dos veces más | ✓ `UPDATE 0`, mismo hash de las variables |
| 4.3 `npm run seed` (plantillas) dos veces | ✓ 17 actualizadas, sin duplicados, mismo hash |
| 5. `npm run test:web78:db` | ✓ 4/4 |
| 6. `test:training` y `test:contacts-today` (y sus `:db`) | ✓ 6/6, 1/1, 7/7, 2/2. Antes fallaban solo por Redis/Postgres apagados |
| 7. `tsc --noEmit` (shared, api, web); `packages/shared` 33/33; todas las `test:*` de `apps/web`; las 59 `test:*` sin base de `apps/api`; **las 39 `test:*:db` de `apps/api`**; `agent-templates.db.test.ts` con `AGENT_TEMPLATES_DB_TEST=1` | ✓ todo en verde |
| 8. Prueba a mano en el navegador | No la hice (era opcional). Lo cubren las pruebas: agente nuevo con los 3 datos (`test:web78:db`); el formulario usa `linkButtonConfigErrors`, que rechaza `http://ejemplo.com` y acepta `baulito.co` (`link-button.test.ts`) |

### Lo que arreglé
**Migración 105 / datos por defecto: duplicaba datos que la plantilla ya traía con otro nombre.** En la base real, varias plantillas guardan el dato con un prefijo o sufijo: `patient_name` (Clinic Receptionist), `guest_name`/`guest_phone` (Restaurant Reservations), `telefono_cliente`/`email_cliente` (Mastershop, Dropi, Venndelo, WooCommerce). La regla solo reconocía los nombres exactos que el servidor copia al contacto, así que la 105 les agregó un `nombre`/`telefono`/`correo` extra: el agente iba a pedir lo mismo dos veces.
- `packages/shared/src/default-contact-variables.ts`: nuevo `contactVariableBaseName` (quita `customer_`, `client_`, `guest_`, `patient_`, `contact_`, `user_` al inicio y `_cliente`, `_paciente`, `_client`, `_customer`, `_contacto`, `_contact` al final) y `coveredContactField`. `missingContactFields`/`withDefaultContactVariables` (agente desde plantilla, seed y la sugerencia del editor) usan esta regla. **No cambia qué se copia al contacto** (`syncVariableToContact` sigue igual): por ejemplo, `telefono_cliente` de Dropi, que puede ser el teléfono de entrega, no pisa `contacts.phone`.
- `105_agent-templates-contact-variables.sql`: la misma regla en SQL (`regexp_replace`). La 105 todavía no corrió en producción, así que se corrigió el archivo.
- Pruebas nuevas: `default-contact-variables.test.ts` (patient_name, guest_*, *_cliente, apellido no cuenta como nombre) y el caso guest/Dropi en `web78.db.test.ts`.
- Base local: el `npm run seed` reescribió las 17 plantillas del seed con la regla corregida. "Restaurant Reservations" (en) no está en el seed: le quité los dos datos que había agregado la 105 vieja (exactamente esos objetos) y volví a correr el `Up` corregido. Resultado: las 22 plantillas cubren nombre, correo y teléfono, sin duplicados (ej. Clinic Receptionist: `patient_name, phone, email, …` sin agregados; Restaurant Reservations: solo se agregó `email`; Mastershop/Venndelo: nada agregado; Tiendanube: solo `telefono`).

### Fuera de web-78 (anotado, no tocado)
- `docker-compose.yml`: aviso de que el atributo `version` es obsoleto (no afecta).
