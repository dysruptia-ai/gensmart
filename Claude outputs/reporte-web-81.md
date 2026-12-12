# Reporte web-81 · Endurecimiento a partir del pentest (corrida A)

Rama `fix/web-81`. Nada desplegado ni tocado en producción. Sin commits (los hace Genner).

## Archivos
| Archivo | Cambio |
|---|---|
| `infra/nginx/gensmart.conf` | Copia de producción + `location = /widget`, `server_tokens off`, sin `X-XSS-Protection` |
| `infra/nginx/snippets/security-headers.conf` (nuevo) | Copia del snippet de producción sin `X-XSS-Protection` |
| `infra/scripts/check-redirects.mjs` (nuevo) | Sigue las redirecciones de rutas públicas y falla si hay bucle |
| `apps/api/src/middleware/security.ts` (nuevo) | `securityHeaders()` (helmet con HSTS 365 d), `credentialedCors()`, `noStore` |
| `apps/api/src/index.ts` | Usa `securityHeaders()` y `credentialedCors()` |
| `apps/api/src/routes/index.ts` | `no-store` en `/api/health` y en todo `/api/auth/*` |
| `apps/api/src/routes/widget.ts` | `no-store` en `GET /:agentId/config`; `/messages` con sesión inexistente → 404 |
| `apps/api/src/routes/auth.ts` | `POST /logout` → 204 sin cuerpo |
| `apps/api/src/routes/media.ts`, `middleware/rateLimiter.ts` | Límite por IP en `/api/media/proxy` (1.200/min, con aviso en el log en cada 429) |
| `apps/web/app/(platform)/widget/[agentId]/page.tsx` | Solo el comentario (el 404 de `/messages` ya reiniciaba la sesión) |
| `apps/api/src/services/web81.test.ts` (nuevo) + `package.json` | `test:web81` y `test:web81:db` |

## 1. Nginx
- **Base:** `infra/nginx/gensmart.conf` es ahora copia exacta de producción (`/etc/nginx/sites-enabled/gensmart` en `Claude outputs/nginx-produccion-2026-12-12.txt`) más los arreglos. Quité lo que había puesto de memoria (`proxy_hide_header`, comentarios y espaciado propios). `diff` contra producción: solo las líneas de abajo.
- **Nuevo en el repo:** `infra/nginx/snippets/security-headers.conf`, copia del snippet de producción que incluyen los tres servidores 443 (X-Frame-Options SAMEORIGIN, nosniff, Referrer-Policy, Permissions-Policy, HSTS), **sin** `X-XSS-Protection`.
- **vuln-0001 (bucle `/widget` ↔ `/widget/`):** bloque `location = /widget` exacto del prompt, antes de `/widget/`. Causa: por el prefijo `/widget/`, Nginx responde 301 de `/widget` a `/widget/` y Next responde 308 de `/widget/` a `/widget`. El bloque exacto no tiene `add_header`, así que hereda las cabeceras del snippet (como `location /`).
- **`server_tokens off;`** en los 6 bloques `server`, que también cubre las páginas de error de Nginx. En `/etc/nginx/nginx.conf` de producción la línea está comentada (`# server_tokens off;`); descomentarla ahí sirve igual. No hace falta hacer las dos cosas.
- **`X-XSS-Protection`:** se quita en dos lugares: el bloque `/widget/` y el snippet.
- **`frame-ancestors *`** solo en `/widget/`, sin cambios.
- **Para que sepas (sin cambio):** como `api.gensmart.co` incluye el snippet, sus respuestas llevan HSTS y X-Frame-Options **dos veces**: una de Nginx y otra de helmet, con los mismos valores. No rompe nada. Si quieres una sola, quita el `include snippets/security-headers.conf;` del servidor de la API; no lo hice para no salirme de lo pedido.

**Prueba local:** Nginx 1.24 en Docker con este archivo y el snippet, certificados de prueba y un servidor falso que imita las 308 de Next:
- `nginx -t`: correcto.
- Script de bucles: las 5 rutas terminan (`/widget` da 404 directo; `/widget/` da 308 y luego 404). Con la primera versión, sin el bloque, `/widget` y `/widget/` fallaban.
- `Server: nginx` sin versión. `/widget/x` lleva `frame-ancestors *`, nosniff, Referrer-Policy y HSTS, sin X-Frame-Options ni X-XSS. `/` lleva `X-Frame-Options: SAMEORIGIN`, HSTS y Referrer-Policy del snippet, sin X-XSS.
- La detección de bucle del script se probó aparte con respuestas falsas: 301 y 308 alternados dan `LOOP`; una cadena sin fin da `MORE THAN 10 HOPS`.

### Pasos para Genner (cuando lo indiques, después del pentest)
```bash
# 1. Respaldo (el archivo habilitado es /etc/nginx/sites-enabled/gensmart; mira si es enlace a sites-available)
ls -l /etc/nginx/sites-enabled/gensmart
sudo cp "$(readlink -f /etc/nginx/sites-enabled/gensmart)" /root/gensmart.nginx.bak-web81
sudo cp /etc/nginx/snippets/security-headers.conf /root/security-headers.conf.bak-web81
# 2. Copiar los archivos del repo (son producción + arreglos) o editar a mano lo mismo:
sudo cp infra/nginx/gensmart.conf "$(readlink -f /etc/nginx/sites-enabled/gensmart)"
sudo cp infra/nginx/snippets/security-headers.conf /etc/nginx/snippets/security-headers.conf
# 3. Probar y recargar
sudo nginx -t && sudo systemctl reload nginx
# 4. Verificar
curl -sI https://www.gensmart.co/widget | head -1                       # 404, sin 301
curl -sI https://www.gensmart.co/no-existe | grep -i '^server'           # server: nginx (sin versión)
curl -sI https://www.gensmart.co/ | grep -i 'x-xss\|x-frame'             # X-Frame-Options SAMEORIGIN, sin X-XSS
curl -sI https://www.gensmart.co/widget/<agentId> | grep -i 'content-security\|x-xss\|x-frame'  # frame-ancestors *, nada más
node infra/scripts/check-redirects.mjs https://www.gensmart.co           # código 0
# Si algo falla: copiar de vuelta los dos respaldos, sudo nginx -t && sudo systemctl reload nginx
```

## 2. API: cabeceras
1. **HSTS:** `max-age=31536000; includeSubDomains`, sin `preload` (`middleware/security.ts`).
2. **`Cache-Control: no-store`:** en todo `/api/auth/*`, en `/api/health` y en `GET /api/widget/:agentId/config`. Para la config elegí `no-store` y no `private, max-age`: se pide una vez al cargar la página, Redis ya la guarda 5 min en el servidor y una copia en el navegador solo retrasaría un cambio de colores o textos, o un agente apagado.
3. **CORS:** **no estaba bien.** Con `cors({ origin: [lista], credentials: true })`, un origen no permitido recibía `Access-Control-Allow-Credentials: true` (sin `Allow-Origin`). Lo comprobé con la versión instalada. Ahora el origen se valida con una función: a un origen no permitido no se le manda ninguna cabecera CORS (ni en la preflight). `Vary: Origin` va siempre. El widget mantiene su propio `cors('*')` sin credenciales.
4. **`X-XSS-Protection`:** helmet la manda en `0` (verificado en la prueba). Está bien.

## 3. Widget
1. **Límite de sesiones:** funciona detrás de Nginx. Prueba con `trust proxy` = 1 (lo que se usa en producción) y `X-Forwarded-For`: 10 sesiones desde la misma IP real pasan, la 11.ª da 429 aunque el cliente cambie lo que pone a la izquierda en `X-Forwarded-For`, y otra IP real sigue pudiendo. No cambié el límite. Nota: el contador sube antes de buscar el agente, así que también cuenta los intentos con agentes inexistentes (bien para frenar abusos).
2. **Dominio del botón:** el servidor rechaza enlaces fuera de la lista (`allowedLinkUrl`) y el widget y la Bandeja solo dibujan el botón si el enlace es `https` (`readLinkButton`). La lista no se pasa al navegador. Sin cambio de código.

## 4. Errores de la API
1. `GET /api/widget/:agentId/messages?sessionId=…` (la ruta real) con una sesión inexistente o de otro agente: ahora da **404 `Session not found`**, igual que las otras rutas de sesión (antes daba 200 `{messages: []}`). La consulta ya filtraba por `agent_id`, así que no revela si la sesión existe en otro agente. El widget ya trataba el 404 de `/messages` reiniciando la sesión. Ojo: un widget abierto con una sesión borrada abre una sesión nueva en la siguiente consulta, en vez de quedarse esperando sin respuesta.
2. `POST /api/auth/logout`: **204 sin cuerpo** siempre, con o sin sesión. El front (`AuthContext` → `api.post`) ya maneja el 204. Sigue pidiendo un `Origin` permitido (CSRF): sin `Origin` válido responde 403, como antes.
3. `GET /api/auth/me`: no aplica (solo existe `PUT`). Sin cambios.

## 5. Proxy de imágenes
- Solo `https`: verificado. `assertSafeUrl` rechaza `http` (`NOT_HTTPS`) salvo en desarrollo con `SSRF_ALLOW_PRIVATE=true`, nunca en producción, y `safeFetch` vuelve a validar cada redirección.
- **Nuevo límite por IP:** 1.200 peticiones por minuto (`MEDIA_PROXY_RATE_LIMIT`), según tu decisión. Si Redis falla, deja pasar, como los otros límites públicos. Sin lista de dominios. `Content-Type` y conversión de WebP a JPEG sin cambios.
- **Aviso en el log:** cada 429 escribe `[rate-limit] media proxy: 429 (n/1200 in 60s)`. No escribe la IP. Es una opción nueva (`logLabel`) del limitador común, apagada en los demás. Para ver si alguien choca con el límite: `grep 'media proxy: 429'` en el log de la API.

## 6. Pruebas
- `npm run test:web81` y `npm run test:web81:db --workspace=apps/api`: 5/5 pasan (HSTS, X-XSS=0, no-store en health/auth/config, CORS con origen permitido, no permitido, preflight y sin origen, logout 204, 404 de sesión inexistente y de otro agente, límite de sesiones con `X-Forwarded-For` + `trust proxy`, límite del proxy y solo https).
- `tsc --noEmit`: api, web y shared sin errores.
- ESLint en los archivos tocados: sin errores.
- Suite completa con Postgres y Redis (`docker compose up -d`):
  - API: los 104 scripts `test*` de `apps/api/package.json`. Pasan 103. `test:agent-pause:db` falló una vez dentro de la corrida en lote (`SyntaxError` al leer una respuesta) y **pasó al repetirlo solo**. Es intermitente, no toca rutas cambiadas aquí (agentes y worker), y lo anoto por si vuelve a pasar.
  - Web: los 25 scripts `test*` pasan. Shared: `test` pasa.

## Dudas para Genner
1. ~~`sudo nginx -T`~~: recibido y aplicado (ver sección 1).
2. ~~Límite del proxy~~: subido a 1.200/min con aviso en el log (tu decisión).

---

# web-81b · Arreglos de la corrida B (autenticada)

Misma rama `fix/web-81`, sin git, sin producción y sin desplegar.

## Archivos
| Archivo | Cambio |
|---|---|
| `apps/api/src/services/session-revocation.ts` (nuevo) | Revocación de sesiones en Redis (`sid` y por usuario), fail-open |
| `apps/api/src/config/jwt.ts`, `middleware/auth.ts`, `config/websocket.ts` | `sid` en los tokens; `requireAuth` y el socket rechazan tokens revocados |
| `apps/api/src/services/auth.service.ts` | `sid` por sesión, que se conserva al renovar; logout, reuso de refresh y recuperar contraseña revocan |
| `apps/api/src/services/social-auth.service.ts` | Al vincular Google cuando se reemplaza la contraseña: revoca también los access tokens |
| `apps/api/src/routes/auth.ts` | Logout revoca también la sesión del `Authorization: Bearer` |
| `apps/api/src/services/plan-web-config.ts` (nuevo), `routes/agents.ts` | `webConfig.voiceMessages/imageVision` en false si el plan no los incluye |
| `apps/api/src/db/migrations/108_web-config-plan-flags.sql` (nueva) | Lo mismo en los agentes ya guardados |
| `apps/api/src/routes/organization.ts` | `analytics-id` solo para Dueño/Admin; `PUT /` con `id` ajeno → 400 |
| `apps/web/contexts/AuthContext.tsx` | La sincronización del client_id de GA4 solo corre para Dueño/Admin (evita 403 a Miembros) |
| `packages/shared/src/link-button.ts` (+ prueba) | `hostToUnicode`, `hostHasNonLatinLetters`, `describeAllowedLinks` |
| `apps/web/components/app/AgentEditor/tools/LinkDomainsPreview.tsx` + `.module.css` (nuevos), `ToolForm.tsx`, `i18n/app/{es,en}.json` | Dominios legibles y aviso de alfabeto en el editor |
| `apps/api/src/routes/stripe-webhook.ts` (nuevo), `index.ts` | Manejador de Stripe fuera de `index.ts` (para probarlo); el error ya no repite el mensaje de la librería |
| `apps/api/src/services/partner.service.ts`, `email.service.ts` | Solo `export` de dos funciones para las pruebas |
| `apps/api/src/services/web81b.test.ts` (nuevo) + `package.json` | `test:web81b` y `test:web81b:db` |

## 1. El logout no invalidaba el access token (vuln-0001)
- **Sesión:** cada inicio de sesión (y cada cambio a una sub-cuenta) crea un `sid`. Va en el access token y en el refresh token, y **se conserva al renovar**. Los refresh tokens anteriores a este cambio no tienen `sid`: en su primera renovación toman como `sid` su `tokenId` y lo conservan desde ahí.
- **Revocar:**
  - El logout pone `auth:revoked:sid:<sid>` en Redis con TTL de 15 min (la vida del access token). Toma el `sid` de la cookie y también del `Authorization` si viene.
  - El reuso de refresh (`TOKEN_REUSE`), la recuperación de contraseña y la contraseña reemplazada al vincular Google ponen `auth:revoked:user:<userId>` = segundo actual (TTL 15 min). Con eso, todo token del usuario emitido **antes** de ese segundo deja de servir. Para el reuso revoco al usuario completo y no solo el `sid`, porque el código ya invalidaba todos sus refresh tokens.
  - `requireAuth` y la conexión del WebSocket rechazan esos tokens con 401.
- **Límite conocido:** un token emitido en el mismo segundo de la revocación del usuario sigue sirviendo hasta que vence. Es a propósito: así un ingreso justo después de cambiar la contraseña funciona. No afecta al logout, que revoca por `sid`.
- **Redis caído o lento: fail-open.** La consulta tiene un tope de 250 ms y, si falla, deja pasar y lo registra en el log como máximo una vez por minuto. Si rechazara, una caída de Redis tumbaría todo el panel; dejando pasar, el riesgo se limita a los 15 minutos del token. Escribir la revocación también es "mejor esfuerzo" (si falla queda en el log, y el refresh igual queda invalidado en Postgres).
- **Cambiar contraseña:** no hay cambio de contraseña con la sesión abierta; solo existe "olvidé mi contraseña" (`resetPassword`) y el reemplazo al vincular Google. Ambos ya invalidaban los refresh tokens y ahora también los access tokens.
- **Quitar a una persona del equipo:** ya funcionaba con otro mecanismo. `orgContext` lee la membresía en cada petición y responde 403 enseguida, el refresh responde `NOT_A_MEMBER` y el socket revisa la membresía al conectar. Sin cambios; hay prueba.

## 2. Plan Solo guardaba `webConfig.voiceMessages/imageVision` (vuln-0002)
- `PUT /api/agents/:id` pone esos flags en `false` si el plan del agente no los incluye: Solo (y partner o un plan desconocido) no tiene ninguno; Starter solo tiene voz. Usa `limitsForAgent`, así que el agente de demo de un socio tiene las funciones de Pro. El resto del `webConfig` se guarda igual, y si las claves no vienen no se agregan.
- **Crear agente, duplicar, plantilla y restaurar versión:** ninguno escribe esos flags. `createAgent` y `duplicateAgent` no copian `web_config`, la plantilla solo pone los textos en español y `rollback` no toca `web_config`. Sin cambios.
- **Para que sepas:** `rollback` restaura `max_tokens` y `context_window_messages` de la versión sin recortarlos al plan actual. No es seguridad (el chat ya recorta `maxTokens` al plan al usarlo), pero lo anoto.
- **Migración 108 (idempotente):** pone en `false` esas claves en los agentes cuyo plan no las incluye (excluye los agentes de demo). En local la corrí y no cambió filas. **Cuenta en producción** antes de migrar:
  ```sql
  SELECT
    COUNT(*) FILTER (WHERE a.web_config ? 'voiceMessages' AND a.web_config->'voiceMessages' IS DISTINCT FROM 'false'::jsonb
                       AND COALESCE(o.plan,'solo') NOT IN ('starter','pro','enterprise')) AS voz,
    COUNT(*) FILTER (WHERE a.web_config ? 'imageVision' AND a.web_config->'imageVision' IS DISTINCT FROM 'false'::jsonb
                       AND COALESCE(o.plan,'solo') NOT IN ('pro','enterprise')) AS imagen
  FROM agents a JOIN organizations o ON o.id = a.organization_id WHERE a.partner_demo_of IS NULL;
  ```
  Lo esperado es que solo aparezca el agente de Pentest B, si Strix no lo revirtió.

## 3. Permisos de organización
1. `GET` y `DELETE /api/organization/analytics-id` ahora piden Dueño o Administrador (Miembro: 403). El `client_id` se guarda al registrarse (Dueño) y al pagar, así que retirarlo es cosa de esos roles. La web solo llama a esas rutas para Dueño o Administrador (`AuthContext`), para que un Miembro no reciba 403 al cambiar las cookies.
2. `PUT /api/organization` con un `id` distinto del de la sesión → 400 sin cambiar nada; con el propio o sin `id` → 200. Revisé las rutas: ninguna toma la organización del cuerpo, todas usan `req.user.orgId` / `req.org.id` (las de sub-cuentas usan parámetros y verifican la relación).

## 4. Dominios del botón con enlace
- Sin restringir comodines ni punycode, como pediste. En el editor, debajo de "Enlaces permitidos", aparece "Cómo se leen tus dominios" cuando un dominio está en punycode o usa letras de otro alfabeto: se ve lo escrito → la forma legible (p. ej. `xn--80ak6aa92e.com → аррӏе.com`), "(con subdominios)" si lleva `*.`, y un aviso si tiene letras que no son latinas. Las tildes y la ñ cuentan como latinas. Para los dominios normales no aparece nada.
- El decodificador de punycode (RFC 3492) quedó en `shared`, sin dependencias nuevas.

## 5. Texto libre en lo que no es React
- **Correos:** todas las plantillas escapan con `escapeHtml` (en `layout.ts`). Los internos (ventas, docs, solicitud de socio) también. En el correo del agente, los `{{valores}}` se escapan y el HTML de la plantilla es de la propia organización. El canal de correo (`bodyToHtml`) escapa antes de poner las negritas. La prueba pasa `<img src=x onerror=alert(1)>` por cada campo de texto de cada correo, en los dos idiomas.
- **HTML armado en el servidor:** la API no arma ninguno. En la web, todo `dangerouslySetInnerHTML` usa contenido fijo del repo (blog, legales, JSON-LD, scripts de consentimiento y de la promo). No hay `llms.txt`.
- **WhatsApp, Telegram, Messenger, Instagram:** van como texto plano (Telegram sin `parse_mode`, WhatsApp solo convierte `**` a `*`), así que no se interpreta HTML.
- **ICS:** `icsText` escapa `\`, `;`, `,` y los saltos de línea según la RFC 5545 (con prueba). No hace falta el prefijo contra fórmulas.
- No sanitizo nada al guardar.

## 6. Límite de intentos en el login
Ya existe y es más estricto que lo sugerido: 5 fallos por correo+IP cada 15 min, 20 fallos por correo cada hora (para intentos repartidos entre IP) y 10 peticiones por minuto por IP. Se cuenta igual exista o no el correo, y responde el mismo `429 TOO_MANY_ATTEMPTS` en los dos casos, así que no revela si el correo existe. No lo cambié; agregué la prueba.

## 7. Webhooks con firma inválida
No había pruebas automáticas; las agregué.
- **WhatsApp, Messenger e Instagram:** responden **200 de inmediato** y descartan lo que no tiene firma válida, sin procesar nada. No lo cambié a 401: Meta pide responder 200 rápido, y si el secreto estuviera mal configurado, un 401 haría que Meta reintentara y pudiera desactivar la suscripción. La prueba comprueba el descarte y que no se crea ningún mensaje.
- **Telegram:** 401 sin secreto o con uno que no es de ningún agente.
- **Correo (Resend):** 401; ya lo probaba `email.test.ts`.
- **Stripe:** 400 (lo que documenta Stripe). El evento no se procesa, y la respuesta ya no repite el mensaje de error de la librería.

## 8. Ya verificado
`PUT /api/notifications/:id/read` lo dejo como está: 200 sin efecto con un id ajeno. Marcar como leída es idempotente, y un 404 solo daría avisos en la interfaz cuando una notificación ya se borró, sin ganar seguridad (no revela nada).

## Pruebas web-81b
- `npm run test:web81b:db --workspace=apps/api`: 16/16, con la prueba del aviso del limitador (429 con aviso y sin la IP).
  - Siempre: decisión de revocación, recorte de `webConfig`, correos con XSS e ICS.
  - Con base: logout (la otra sesión sigue y el token renovado conserva la sesión), logout solo con Bearer, reuso de refresh, recuperación de contraseña, quitar del equipo, PUT de agente en Solo y Pro, analytics-id, PUT /organization, límite de login y webhooks.
- `packages/shared`: prueba nueva de punycode y alfabeto.
- `tsc --noEmit` sin errores en los tres paquetes. ESLint sin errores en lo tocado (`shared` no tiene configuración de lint: solo avisos de "archivo ignorado").
- **Suite completa** con Postgres y Redis: 132 scripts (shared 1, web 25, API 106). Pasaron 130 a la primera; las otras dos fallaron y quedaron arregladas:
  - `test:ga4-purchase`: una prueba buscaba el texto exacto del montaje de `/analytics-id`. La actualicé para que exija también `requireRole('owner', 'admin')`.
  - `test:conv-actions`: se quedaba colgado. `middleware/auth.ts` importaba Redis al cargarse, y en los scripts sin `--test-force-exit` la conexión abierta no dejaba terminar el proceso. Ahora `session-revocation.ts` abre Redis solo en el primer uso (igual que `attempt-limiter`). En el servidor no cambia nada (Redis ya estaba abierto); solo afecta al importar en pruebas o scripts.
  - Repetidos después del arreglo: `ga4-purchase`, `conv-actions`, `conv-actions:db`, `web81`, `web81:db`, `web81b` y `web81b:db` pasan. `test:agent-pause:db`, el intermitente de web-81, pasó esta vez.

## Verificación en producción (cuando despliegues; cuentas Pentest A y B)
1. **Logout invalida el token:** inicia sesión con Pentest A en dos navegadores. En el primero, copia el access token (DevTools → una petición a `/api/...` → `Authorization`) y cierra sesión. Luego:
   `curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer <token>" https://api.gensmart.co/api/agents` → **401**. En el segundo navegador el panel sigue funcionando.
2. **Flags de Solo:** con Pentest B (Solo), `PUT /api/agents/<agente>` con `{"webConfig":{...lo actual..., "voiceMessages":true,"imageVision":true}}` → 200, y el `GET` muestra ambos en `false`. Antes, corre la consulta de conteo de la migración 108 y luego `npm run db:migrate`.
3. **Miembro sin analytics-id:** con un Miembro de la organización de Pentest A, `curl -X DELETE -H "Authorization: Bearer <token>" https://api.gensmart.co/api/organization/analytics-id` → **403**. Con el Dueño → 204.
4. `PUT /api/organization` con `{"id":"<otra org>","name":"x"}` → 400.
5. En el editor de una herramienta "Botón con enlace", escribe `xn--80ak6aa92e.com`: aparece la forma legible y el aviso.

## Dudas web-81b
1. ¿Te sirve el fail-open de la revocación o prefieres fail-closed (Redis caído = nadie entra al panel)?
2. ¿Quitamos el snippet de cabeceras del servidor de la API para que HSTS y X-Frame-Options no salgan dos veces?
