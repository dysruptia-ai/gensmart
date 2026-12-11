# web-78 · Selector de modelo, nombre del contacto, enlaces, botón "Compra aquí" y códigos de socio

## Reglas
- Rama: `fix/web-78`, creada por Genner desde `main` actualizado (ya con web-76d). Si el código no coincide con lo que dice este prompt, manda el código: verifica antes de cambiar.
- No ejecutes `git add/commit/merge/reset/checkout/stash/push` (tampoco `git stash` para verificar) ni toques producción. No imprimas `.env` ni claves.
- Textos de la interfaz en español y en inglés (`apps/web/i18n/app/es.json` y `en.json`), con el mismo tono de la app.
- Siguiente migración libre (la última es `104_…`): revisa el número antes de crearla.
- Al terminar, escribe `Claude outputs/reporte-web-78.md`: qué cambiaste por punto, archivos, migraciones, pruebas, decisiones que tomaste y dudas.
- Los arreglos del pentest van en otro prompt; no los busques aquí.

## 1. Nota confusa en el selector de modelo del agente
- Hoy, con **Claude Haiku 5.5** elegido en una cuenta en prueba gratis, debajo del selector sale "Claude Haiku 4.5 está desde el plan Starter.", y parece que habla del modelo elegido.
- Dónde: `apps/web/components/app/AgentEditor/SettingsTab.tsx`, textos `lockedNote_one` / `lockedNote_other`.
- Arreglo: el bloqueo se muestra **junto a cada opción bloqueada de la lista** (por ejemplo, una etiqueta "Desde Starter" y la opción deshabilitada). Debajo del selector solo va una nota si el modelo **elegido** no está en el plan (caso de una cuenta que bajó de plan): "Este modelo no está en tu plan. Elige otro o mejora tu plan." con el enlace a Facturación que ya se use en la app. Revisa que el servidor siga rechazando un modelo fuera del plan (no cambies esa regla).

## 2. Nombre, correo y teléfono por defecto en "Datos a capturar"
- Hoy un contacto queda "Sin nombre" si el agente no tiene "Datos a capturar" y la conversación tiene menos de 6 mensajes (el análisis del contacto no corre antes).
- Arreglo:
  1. **Agentes nuevos** (desde cero, con el asistente y desde plantilla) nacen con tres datos a capturar activados y editables: nombre, correo y teléfono. Usa las claves que ya reconoce la plataforma para copiar al contacto (`NAME_VARIABLE_KEYS` y las de correo y teléfono que use `syncVariableToContact`), con descripciones cortas en el idioma de la organización. Si una plantilla ya trae alguno, no lo dupliques.
  2. Plantillas (`agent-templates.seed.ts` y la tabla `agent_templates`): que también los traigan (migración o seed idempotente que no duplique).
  3. **Agentes existentes: no se tocan** (son configuraciones de los clientes). En "Datos a capturar", si a un agente le falta alguno de los tres, muestra una sugerencia con un botón "Agregar nombre, correo y teléfono" que los agrega sin borrar lo que hay.
  4. En WhatsApp el teléfono ya se conoce (`wa_from`): la instrucción del dato teléfono no debe hacer que el agente se lo pida al cliente en WhatsApp. Revisa cómo se arman las instrucciones de captura y ajústalo para ese canal.
  5. Pruebas: agente nuevo con los tres datos; plantilla sin duplicados; agente existente sin cambios; el nombre capturado llega a `contacts.name` con una conversación de 2 mensajes.

## 3. Enlaces que se pueden abrir con un clic en la Bandeja y en el widget
- Bandeja: `apps/web/components/app/Inbox/ThreadBubble.tsx`. Widget: `apps/web/app/(platform)/widget/[agentId]/page.tsx`. Hoy el texto de los mensajes no convierte los enlaces.
- Arreglo: una función compartida que parte el texto en segmentos de texto y enlaces (sin `dangerouslySetInnerHTML`). Solo `http://` y `https://` (nunca `javascript:`, `data:` ni otros). Quita del enlace la puntuación final (`.`, `,`, `)`, `!`, `?`, `:`), salvo un `)` que cierre un `(` dentro del enlace. `target="_blank" rel="noopener noreferrer nofollow"`. El texto guardado no cambia. Que también funcione en otras vistas que muestran el texto del mensaje si usan el mismo componente (no busques más allá).
- Pruebas de la función: enlace al final de frase, entre paréntesis, varios enlaces, `javascript:` ignorado, texto sin enlaces igual.

## 4. Herramienta "Botón con enlace" (pedido de El Baulito)
- Ya existe `sendCtaUrlMessage` en `apps/api/src/services/whatsapp.service.ts` (mensaje interactivo `cta_url`), usado hoy solo por la derivación (`human-handoff.service.ts`), y el widget y la Bandeja ya dibujan el botón de la derivación. Reutiliza todo eso.
- Arreglo:
  1. Herramienta nueva que el dueño activa en **Herramientas**, con: texto del botón por defecto (ej. "Compra aquí", máx. 20 caracteres) y una **lista de enlaces permitidos** (URL completas `https://…` o dominios como `baulito.co`, que incluye sus subdominios y rutas). Sigue el patrón de las herramientas de plataforma como `send_media` (`send-media.service.ts`) para registrarla en el worker y en "Probar".
  2. La herramienta del LLM recibe: `texto` (cuerpo, máx. 1024), `url` y `texto_boton` opcional (máx. 20, si no viene usa el por defecto). El servidor **rechaza cualquier `url` que no esté en la lista permitida** (compara el host después de normalizar; nada de `http`, credenciales en la URL ni puertos raros) y le devuelve al modelo un error corto para que responda sin botón. Esto protege contra enlaces inventados o metidos por el cliente.
  3. WhatsApp: se envía con `sendCtaUrlMessage`. Si Meta lo rechaza (por ejemplo, la ventana de 24 horas cerrada o un error de interactivos), se manda el texto con el enlace al final como mensaje normal. Widget: el texto con un botón igual al de la derivación. Bandeja: se ve el botón. Se guarda en el `metadata` del mensaje (por ejemplo `link_button: { url, text }`) sin cambiar el contenido de texto.
  4. Cupo del plan: cuenta como parte de la misma respuesta (una respuesta = un mensaje, como en web-76), no como un mensaje extra.
  5. Descripción de la herramienta para el LLM: úsala cuando el cliente quiera comprar, ver el catálogo o ir a una página de la lista; no la uses en todos los mensajes; un botón por mensaje. Descripción estable (sin datos por conversación, para no romper el caché de web-76d) y herramientas en orden por nombre (web-76c).
  6. Pruebas: URL permitida y no permitida, dominio y subdominio, `http://` rechazado, texto del botón de más de 20 caracteres recortado, respaldo a texto si falla el interactivo, la Bandeja y el widget muestran el botón.
- En el reporte, describe la prueba en "Probar" con El Baulito: enlace permitido `https://baulito.co/productos/`, el cliente pide ver el catálogo y el agente manda el botón "Compra aquí".

## 5. Código de referido de socios: identificador corto para todos (pedido de Nilson)
- Hoy `generatePartnerCode` (`apps/api/src/services/partner.service.ts`) arma `NOMBRE-XXX` (ej. `PRUEBA-JVL`); `PARTNER_CODE_REGEX` en `packages/shared/src/partners.ts` y el `CHECK` de la tabla `partners` (migración 092) exigen ese formato.
- Decidido: **todos** los códigos pasan a **10 caracteres al azar** del alfabeto `PARTNER_CODE_ALPHABET` (sin I, O, 0, 1), con `crypto.randomInt`, sin el nombre del socio (ej. `K7M2QX9PRT`). No hay socios reales en producción, solo de prueba: no hace falta aceptar el formato viejo.
- Arreglo:
  1. `generatePartnerCode` y `PARTNER_CODE_REGEX` con el formato nuevo; sigue `UNIQUE` con reintento.
  2. Migración: regenerar el código de cada socio que exista (de prueba, como `GENNER-3Y2` y `PRUEBA-JVL`) y después cambiar el `CHECK` al formato nuevo. Si alguna tabla guarda el código en otra parte (clics, `organizations.signup_ref_code`, referidos), revisa si debe actualizarse o si es solo historial y déjalo como está; explícalo en el reporte.
  3. Revisa y actualiza todo lo que valida o muestra el código: registro (`?ref=`, el chip "Código del enlace"; al escribirlo a mano aceptar minúsculas y espacios), conteo de clics, Admin › Socios, panel del socio, QR, correos, analítica (`flow`/`promo`). Que no se confunda con los códigos promocionales.
  4. Sin endpoint público para validar códigos (igual que web-77).
  5. Pruebas: formato, unicidad, normalización al escribirlo, la migración regenera y el `CHECK` nuevo rechaza el formato viejo.

## Verificación final
- `npm run typecheck`, lint de los archivos tocados y pruebas de `apps/api`, `apps/web` y `packages/shared` en verde (si alguna suite necesita Postgres local y no está levantado, dilo en el reporte).
- Revisa SEO, GEO e indexación solo si tocas páginas públicas (el registro con `?ref=` no debe indexarse con el parámetro; confirma que siga así).
