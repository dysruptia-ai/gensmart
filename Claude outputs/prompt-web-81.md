# web-81 · Endurecimiento a partir del pentest (corrida A, 12 dic.)

## Reglas
- Rama: `fix/web-81`, creada por Genner desde `main` actualizado (ya con web-80). Si el código no coincide con lo que dice este prompt, manda el código: verifica antes de cambiar.
- No ejecutes `git add/commit/merge/reset/checkout/stash/push/mv/restore` ni toques producción. No imprimas `.env` ni claves.
- **No se despliega mientras corre la corrida B del pentest.** Trabaja y prueba en local; Genner despliega cuando termine el pentest.
- Al terminar, escribe `Claude outputs/reporte-web-81.md`: qué cambiaste por punto, archivos, pruebas, decisiones y dudas.
- Informe de la corrida A: `~/strix_runs/strix_runs/www-gensmart-co_4fa9/penetration_test_report.md` (léelo si necesitas el detalle; no copies credenciales).

## 1. Nginx: que el repo quede igual que producción y con los arreglos
En producción el bloque del servidor de `www.gensmart.co` tiene, entre otros, `location /_next/static/`, `location /widget/` (con `proxy_pass http://127.0.0.1:3000`, timeouts de 120 s y cabeceras para incrustar el widget: `X-Frame-Options ""`, `Content-Security-Policy "frame-ancestors *"`, `X-Content-Type-Options`, `X-XSS-Protection`, `Referrer-Policy`, `Strict-Transport-Security`) y `location /` con WebSocket. `infra/nginx/gensmart.conf` del repo **no** tiene el bloque del widget: el repo está desactualizado.
1. Actualiza `infra/nginx/gensmart.conf` para que refleje producción (Genner te pasará la salida completa de `sudo nginx -T` para ese servidor si la necesitas; pídesela en el reporte si no la tienes y deja marcado lo que falta).
2. Agrega los arreglos (en el repo; Genner los aplica en el servidor después del pentest con los pasos que dejes en el reporte):
   - **Bucle `/widget` ↔ `/widget/` (vuln-0001):** bloque exacto antes de `location /widget/`:
     ```nginx
     location = /widget {
         proxy_pass http://127.0.0.1:3000;
         proxy_http_version 1.1;
         proxy_set_header Host $host;
         proxy_set_header X-Real-IP $remote_addr;
         proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
         proxy_set_header X-Forwarded-Proto $scheme;
     }
     ```
     Resultado esperado: `curl -sI https://www.gensmart.co/widget` responde 404 (la página 404 de la app), sin 301.
   - `server_tokens off;` (no mostrar `nginx/1.24.0 (Ubuntu)`), también en las páginas de error.
   - Quitar `X-XSS-Protection` (obsoleta) de los bloques que la agregan.
   - Mantener `frame-ancestors *` solo en `/widget/` (decisión aceptada: el widget se incrusta en sitios de clientes).
3. En el reporte: los pasos exactos para Genner (copia de respaldo del archivo, editar, `sudo nginx -t`, `sudo systemctl reload nginx`, verificaciones con `curl`).
4. Prueba automática (script o test) que siga las redirecciones de rutas públicas clave (`/widget`, `/widget/`, `/partner/X/`, `/invitacion/X`, `/login/`) y falle si hay un bucle. Puede correr contra una URL base configurable.

## 2. API: cabeceras
1. **HSTS en la API:** `helmet` hoy deja 180 días. Subir a 365 días con `includeSubDomains` (sin `preload` por ahora).
2. **`Cache-Control: no-store`** en respuestas de autenticación (`/api/auth/*`), `GET /api/widget/:agentId/config` (o `private, max-age` corto si el widget lo necesita para rendimiento; justifícalo) y `/api/health`.
3. **CORS:** que `Access-Control-Allow-Credentials: true` no salga en respuestas a orígenes no permitidos (verifica qué hace hoy `cors` con `credentials: true` y un origen no permitido; si solo sale con orígenes permitidos, documenta que ya está bien).
4. Revisa que `X-XSS-Protection` no lo agregue también la API (helmet nuevo lo pone en 0; está bien).

## 3. Widget
1. **Sesiones del widget:** ya existe `checkSessionRateLimit` (10 por IP por hora) en `POST /api/widget/:agentId/session`. Strix no lo vio porque solo probó 3. Verifica que funcione detrás de Nginx (IP real con `trust proxy`) con una prueba; no cambies el límite salvo que encuentres un fallo.
2. **Validación del dominio del botón en el navegador:** el servidor ya rechaza enlaces fuera de la lista (`allowedLinkUrl`). Como defensa adicional, el widget y la Bandeja solo dibujan el botón si el enlace es `https` (ya lo hace `readLinkButton`); no hace falta pasar la lista al navegador. Documéntalo en el reporte (sin cambio de código salvo que encuentres algo).

## 4. Errores de la API (consistencia)
1. `GET /api/widget/:agentId/session/:sessionId/messages` (o la ruta real) con un `sessionId` inexistente: que responda 404 igual que las otras rutas de sesión, sin revelar si existe en otro agente.
2. `POST /api/auth/logout` sin credenciales: responder 204 sin cuerpo (hoy devuelve un mensaje de éxito).
3. `GET /api/auth/me` no existe (solo `PUT`): no cambies nada; anótalo como no aplica.

## 5. Proxy de imágenes (`/api/media/proxy`)
- Strix descartó SSRF. La conversión de WebP a JPEG es a propósito (WhatsApp y el widget no aceptan WebP): no cambies el `Content-Type`.
- Defensa adicional recomendada: límite de peticiones por IP (si no lo tiene) y que solo atienda `https` (ya lo hace `assertSafeUrl`/`safeFetch`; verifica). No agregues una lista de dominios permitidos (los catálogos de clientes usan muchos CDN).

## 6. Pruebas
- Pruebas de cada cambio de la API (HSTS, `no-store`, CORS con origen no permitido, 404 de sesión inexistente, logout 204, límite de sesiones con IP de `X-Forwarded-For` y `trust proxy`).
- `tsc --noEmit` en los tres paquetes, lint de lo tocado y todas las pruebas (con Postgres y Redis: `docker compose up -d`).
