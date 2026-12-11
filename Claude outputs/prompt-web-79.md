# web-79 · Página de invitación del socio y ajustes para liberar el programa de socios

## Reglas
- Rama: `fix/web-79`, creada por Genner desde `main` actualizado (ya con web-78). Si el código no coincide con lo que dice este prompt, manda el código: verifica antes de cambiar.
- No ejecutes `git add/commit/merge/reset/checkout/stash/push` (tampoco `git stash`) ni toques producción. No imprimas `.env` ni claves.
- Textos en español y en inglés, con el tono del sitio. Siguiente migración libre (la última es `106_…`), solo si hace falta.
- **No cambies** las rutas que usa Nilson para la analítica (`/register`, `/register?plan=…`, `/dashboard`, `success_url` de Stripe) ni los eventos `sign_up` / `start_trial` (web-76), salvo agregar el valor de `flow` que se indica abajo.
- Revisa SEO, GEO e indexación en todo lo público que toques.
- Al terminar, escribe `Claude outputs/reporte-web-79.md`: qué cambiaste por punto, archivos, pruebas, decisiones y dudas.

## Contexto
Hoy el enlace del socio es `https://www.gensmart.co/?ref=CODIGO` (`apps/web/components/app/Partners/partnersFormat.ts`). `PartnerRefCapture` (en `apps/web/app/(site)/[lang]/layout.tsx`) lee `?ref=` en cualquier página, guarda la cookie `gs_ref` (`apps/web/lib/partner-ref.ts`), avisa el clic a `POST /api/partners/click` y quita `?ref=` de la barra. El visitante cae en el home, pierde el contexto y se pierde antes de registrarse. Nilson quiere, como Tiendanube (`https://www.tiendanube.com/partners/dysruptia`), una **página exclusiva de invitación** enfocada en registrarse. El programa no se ha lanzado: solo hay socios de prueba.

## 1. Página de invitación del socio
1. **Rutas:** `https://www.gensmart.co/invitacion/CODIGO` (español) y `https://www.gensmart.co/en/invitation/CODIGO` (inglés), con el código de 10 caracteres de web-78. Respeta el esquema de rutas por idioma del sitio (`apps/web/app/(site)/[lang]/…`, web-18) y su selector de idioma (que la otra versión conserve el código). Normaliza el código con `normalizePartnerCode` (minúsculas, espacios y guiones).
2. **Diseño: el de Nilson.** Descarga tú los HTML de `https://dysruptia.co/gensmart-preview/invitacion.html` (español) y `https://dysruptia.co/gensmart-preview/en/invitation.html` (inglés) y guárdalos en `design/web/invitacion.html` y `design/web/en/invitation.html`; descarga también los recursos que usen (CSS, imágenes, video) y que no estén ya en `design/web/assets/`, en la misma estructura. Solo de ese dominio; no ejecutes scripts descargados. Si no puedes descargarlos, dilo y no inventes el diseño. Constrúyela con los componentes del sitio (header, footer, botones, tipografía y estilos que ya existen), con las secciones del diseño en este orden: hero "Convierte cada mensaje en una venta" con el chat de ejemplo; **formulario de registro en la misma página** (Google, nombre, correo, contraseña, términos) con su estado "Revisa tu correo"; video; comparación; casos de uso; seis canales; "tus días de prueba paso a paso"; preguntas frecuentes (con la de la comisión del socio); llamado final. Si algo del diseño no existe todavía como componente, créalo siguiendo `design/web/DESIGN.md`.
3. **Quién invita (decidido por Nilson): solo el nombre, sin logo.** Dentro del hero, justo encima del título, una etiqueta pequeña tipo pill (fondo verde claro del sistema de diseño, texto oscuro), visible igual en teléfono, con el texto "**<nombre> te invita a probar GenSmart**" (en inglés: "**<name> invites you to try GenSmart**"), por ejemplo "Dysruptia te invita a probar GenSmart". El nombre es el de la ficha del directorio (`partner_directory_profiles`, ligada por `partner_id`) si el socio tiene ficha publicada; si no, el nombre que usa Admin › Socios. No mostrar logo. Nunca mostrar el correo ni datos privados del socio. El texto de la pregunta frecuente de la comisión puede nombrar al socio.
4. **Días de prueba: no escribir 14.** La prueba es de **15 días** y sale de la configuración (`getTrialDurationDays()` en `auth.service.ts`). Toda mención en la página ("tus 15 días…", preguntas frecuentes) usa ese valor, no un número fijo.
5. **Sin código promocional:** el `?code=GENSMART-LAUNCH` del diseño era solo un ejemplo. La página no aplica ningún código promocional. El campo "Tengo un código promocional" del registro puede seguir como en `/register` si el formulario lo trae.
6. **Atribución:**
   - Al abrir la página con un código de socio **aprobado**: guardar la cookie `gs_ref` (como hoy) y contar el clic (`POST /api/partners/click` con `path`), una vez por visita.
   - El registro desde el formulario de la página (correo o Google) queda atribuido al socio por el mismo camino que hoy usa `/register` (cookie `gs_ref` y el `ref` interno del flujo de Google en `lib/oauth-links.ts`). Si el visitante navega por el sitio y se registra después en `/register`, también queda atribuido (cookie).
   - Evento `sign_up` con `flow` = `partner_invite` (además de lo que ya manda web-76). Documenta en el reporte el valor para Nilson.
   - Código inexistente, con formato inválido o de un socio no aprobado: la página se muestra igual **sin** bloque "Te invita", sin cookie y sin contar el clic. Misma respuesta y mismo tiempo para no revelar qué códigos existen.
7. **Indexación:** `noindex, follow`, sin canonical a sí misma, fuera del `sitemap`, y no enlazada desde el sitio. `robots.txt` no debe bloquearla (Google tiene que poder leer el `noindex`). Revisa el `llms.txt` o equivalente si existe (que no la liste).
8. **Seguridad y abuso:** el nombre se lee en el servidor (sin endpoint público nuevo que diga si un código existe; si hace falta uno, con límite de peticiones y la misma respuesta para inexistente y no aprobado). Escapar el nombre (texto, nunca HTML).
9. Rendimiento: página estática o con caché por código; imágenes con tamaño fijo (sin saltos de diseño).

## 2. El enlace del socio apunta a la página nueva y se quita `?ref=`
1. `partnersFormat.ts` y todo lo que arma el enlace (panel del socio, QR, correos, Admin › Socios, plantillas de correo de `emails/registry.ts`) usan la página nueva: `https://www.gensmart.co/invitacion/CODIGO`. En el panel, si el socio usa la app en inglés, mostrar también la versión en inglés (o un selector de idioma del enlace).
2. **Se deshabilita `?ref=` en el sitio** (decidido: no se ha lanzado y solo hay enlaces de prueba). Quita `PartnerRefCapture` del layout del sitio y la lectura de `?ref=` en `/register` como entrada pública. La única entrada de atribución es la página de invitación. Mantén solo lo interno necesario (el `ref` del flujo de Google si sigue haciendo falta, y la cookie). Actualiza pruebas.
3. Comprueba que `POST /api/partners/click` siga con su límite de peticiones y que solo cuente socios aprobados.

## 3. Formulario de `/partners`: el mensaje de resultado no se ve
- En `https://www.gensmart.co/partners`, al enviar el formulario de socio (`apps/web/components/site/partners/PartnerSignupForm.tsx`) el mensaje de resultado queda fuera de la pantalla y no se ve.
- Arreglo: al terminar el envío (éxito o error), llevar la vista al mensaje (`scrollIntoView` con desplazamiento suave, respetando `prefers-reduced-motion`) y mover el foco al mensaje (`tabIndex={-1}`, `role="status"` para éxito y `role="alert"` para error) para lectores de pantalla. Revisar también en teléfono y con el header fijo (que el mensaje no quede tapado). Lo mismo en el formulario de la página de invitación.

## 4. Detalles encontrados el 11 dic. en las pruebas de web-78
1. **"Probar" no convierte los enlaces:** usar `LinkifiedText` también en `apps/web/components/app/AgentEditor/TestChat.tsx` para el texto del agente y del cliente.
2. **Texto sin traducir:** el campo Nombre del formulario de "Botón con enlace" muestra `agentEditor.tools.form.namePlaceholder.link_button`. Agregar la clave en `es.json` y `en.json` (por ejemplo "Botón de pago" / "Checkout button"). Revisar que no falte ninguna otra clave de web-78 (una prueba que compare las claves de `es.json` y `en.json` y las que usa el código, si no existe ya).
3. **Botones encima del catálogo:** al agregar una herramienta con el editor angosto (~640 px), "Cancelar" y "Guardar herramienta" tapan la lista de herramientas ("Aviso por correo"). Que la barra de botones no se superponga al catálogo en pantallas angostas.

## 5. Pruebas
- Página de invitación: código aprobado (bloque "Te invita" con el nombre, sin logo; cookie; un clic), socio con ficha publicada y sin ficha, código inexistente / inválido / no aprobado (sin bloque, sin cookie, sin clic, misma respuesta), minúsculas y espacios, las dos versiones de idioma, `noindex` y fuera del sitemap, días de prueba desde la configuración.
- Registro desde la página (correo; y Google hasta el punto que se pueda probar en local) atribuido al socio; `sign_up` con `flow: partner_invite`.
- `?ref=` ya no hace nada en el home ni en `/register`.
- Enlace nuevo en el panel del socio, el QR, Admin y los correos.
- Formulario de `/partners`: el mensaje se ve y recibe el foco.
- Los 3 detalles del punto 4.
- `tsc --noEmit` en los tres paquetes, lint de lo tocado y todas las pruebas (con Postgres y Redis levantados: `docker compose up -d`; si algo no se puede correr, dilo).
- En el reporte, la lista de pasos para que Genner y Nilson lo prueben en producción con el socio de prueba "Prueba Socios GenSmart" (código `SBVTKNPP2B`).
