# Reporte web-79 · Página de invitación del socio y ajustes para liberar el programa de socios

Rama `fix/web-79`. Sin commits, sin push y sin tocar producción. Incluye los dos cambios de Nilson que llegaron durante el trabajo: **solo el nombre, sin logo**, y el bloque como **pill "<nombre> te invita a probar GenSmart"** justo encima del título.

**Valor para Nilson (analítica):** el evento `sign_up` de la página de invitación sale con **`flow: partner_invite`**, con correo (`method: email`) y con Google (`method: google`). El resto de valores no cambia: `normal`, `partner`, y `promo` yes/no. Las rutas `/register`, `/register?plan=…`, `/dashboard` y el `success_url` de Stripe no cambian.

---

## 1. Página de invitación del socio

**Rutas.** `/invitacion/CODIGO` (es) y `/en/invitation/CODIGO` (en), servidas desde `app/(site)/[lang]/invitation/[code]`.
- `proxy.ts` reescribe la versión en español a la ruta interna y le pone `X-Robots-Tag: noindex, follow`. También manda `/es/invitation/X` con un 308 a `/invitacion/X`. Sin código (`/invitacion`, `/en/invitation`) responde 404.
- El código se normaliza con `normalizePartnerCode`: `/invitacion/sbvt%20knpp2b` funciona igual que `/invitacion/SBVTKNPP2B`.
- El selector de idioma del header y el aviso de idioma conservan el código: `counterpart()` ahora entiende la invitación.

**Diseño.** Descargué `invitacion.html` y `en/invitation.html` de dysruptia.co a `design/web/` (sin ejecutar scripts).
- CSS, JS, imágenes y logos ya estaban en `design/web/assets/` y son idénticos a los del servidor (lo comprobé byte a byte).
- Los videos (`assets/video/*`) no estaban. Los copié de `apps/web/public/video`, que son los mismos: mismo tamaño en el servidor y los `.vtt` idénticos byte a byte.
- Ojo: `design/` completo aparece como no versionado en git.

La página está hecha con el header, el footer, `SiteButton`, `SiteLink`, `FaqList` y los tokens `--gs-*` / Sora / Geist. Las secciones van en el orden del diseño:
1. Hero con el chat de las 11:48 p.m. (animado; completo si se pide menos movimiento).
2. Formulario en el "ticket", con su estado "Revisa tu correo".
3. Video: el póster primero, y el video solo se descarga al pulsar.
4. Con y sin agente: las barras se llenan al entrar en pantalla.
5. Procesos.
6. Seis canales.
7. Tus N días, paso a paso.
8. Preguntas frecuentes.
9. Llamado final.

Además hay una barra fija en el teléfono, como en el diseño, y la página no muestra el chat flotante del sitio (el diseño lo oculta).

**Quién invita.**
- Pill "**Dysruptia te invita a probar GenSmart**" / "**Dysruptia invites you to try GenSmart**", en verde claro (`--gs-brand-soft`) con tinta oscura, justo encima del título. Se ve igual en el teléfono.
- El ticket muestra además "Invitado por / <nombre>" y el código.
- El nombre sale de la ficha publicada del directorio (`partner_directory_profiles` por `partner_id`) o, si no hay ficha, del de Admin › Socios (`display_name`). Va siempre como texto: lo comprobé con un nombre que trae `<b>`, y se escapa.
- No se lee ni se muestra ningún logo, ni el correo.

**Días de prueba.** Salen de `getTrialDurationDays()`, que ahora está exportada en `auth.service.ts`, a través de la API. Ningún texto tiene "14". Lo probé cambiando `trial_duration_days` a 21: la página mostró 21 en todas las menciones y después lo dejé en 15.

**Sin código promocional.** La página no aplica ningún código y el formulario no trae el campo.

**Atribución.**
- Con un socio **aprobado**:
  - La página guarda la cookie `gs_ref` y manda `POST /api/partners/click` con `path`, una vez por carga. La API además lo cuenta una sola vez por IP y día.
  - El registro con correo manda `ref` = el código.
  - Con Google, el `ref` viaja en el inicio de OAuth (`lib/oauth-links.ts`), junto con `source=partner_invite`.
  - Si la persona navega y se registra después en `/register`, la cookie la atribuye.
- Código inexistente, con formato inválido o de un socio no aprobado: sin pill, sin cookie y sin clic.
  - En la build de producción, el HTML de un código pendiente y el de uno inexistente son **idénticos byte a byte**.
  - La API hace la misma consulta en los tres casos: un código inválido se busca como `''`.

**Formulario.**
- Campos: Google, nombre, correo, contraseña y términos.
- La API pedía "nombre del negocio" y el diseño no lo trae. Lo resolví así: `organizationName` pasó a ser **opcional** en `registerSchema`. Sin él, la organización toma el nombre de la persona, con un sufijo al azar en el slug para que dos "Ana Pérez" no choquen. `/register` no cambia: sigue pidiéndolo.
- Agregué Turnstile, que la API exige y el diseño no trae.
- La pista de la contraseña dice la regla real: 8 caracteres, una mayúscula y un número. El diseño decía solo 8.

**Indexación.**
- `noindex, follow` en el meta y en la cabecera, sin canonical y sin hreflang.
- No está en el `sitemap` (no está en el registro de rutas), no hay enlaces desde el sitio, `robots.txt` no la bloquea y `llms.txt` no la menciona (todo comprobado).

**Seguridad.**
- Nuevo `GET /api/partners/invite/:code`, que devuelve `{ partner: { name } | null, trialDays }`.
- Lo llama el servidor del sitio con la cabecera `x-site-secret` = `REVALIDATE_SECRET`, el secreto que ya comparten la web y la API desde web-65.
- Sin el secreto tiene límite de **60 por IP cada 10 minutos**, y la respuesta es la misma para un código inexistente y uno no aprobado.

**Rendimiento.**
- La página se renderiza por petición, y quién invita se cachea **por código** 5 minutos (caché de datos de Next).
- Todos los códigos inválidos comparten una sola entrada de esa caché.
- El póster y los logos tienen tamaño fijo, y el video está en una caja 16:9.

## 2. El enlace apunta a la página nueva y se quita `?ref=`
- `partnerLink(code, lang)` arma ahora `https://www.gensmart.co/invitacion/CODIGO` o `…/en/invitation/CODIGO`.
- **Panel del socio:** el enlace y el QR tienen un selector ES/EN que empieza en el idioma de la app. Los "textos listos para copiar" usan el enlace del idioma de cada texto.
- **Admin › Socios:** junto al código se muestra el enlace.
- **Correo "Socio aprobado":** el enlace va en el idioma del socio. También actualicé la muestra de `emails/registry.ts`.
- **`?ref=` deshabilitado:**
  - Borré `PartnerRefCapture` y `urlWithoutRef`.
  - `/register` ya no lee `?ref=`; solo la cookie.
  - Se mantienen la cookie y el `ref` interno del flujo de Google.
  - Probado en el navegador: `/?ref=X` y `/register?ref=X` no guardan cookie ni cuentan clic.
- **`POST /api/partners/click`:** sigue con su límite de 30 por IP cada 10 minutos y solo cuenta socios aprobados. Tiene prueba con la base de datos.
- **Textos:** actualicé la tarjeta del panel, la de `/partners`, la Política de cookies y los Términos del programa de socios (es/en), que hablaban de `?ref=`. Ver duda 1.

## 3. Formulario de `/partners`: el mensaje de resultado
- Nuevo `components/site/revealMessage.ts`: lleva la vista al mensaje con desplazamiento suave (instantáneo si se pide menos movimiento, y `block: center`) y le pasa el foco.
- `PartnerSignupForm`: el éxito o "ya existe" es `role="status"` y el error es `role="alert"`, los dos con `tabIndex={-1}` y `scroll-margin-top` para que el header fijo no los tape.
- El formulario de la invitación hace lo mismo. Probado en el navegador en escritorio (1366 px) y en el teléfono (390 px): el mensaje queda a la vista y con el foco.

## 4. Detalles de web-78
1. **"Probar"** usa `LinkifiedText` en los mensajes del agente y del cliente, con enlaces subrayados en el color de cada burbuja.
2. **`namePlaceholder.link_button`:** agregué "Botón de pago" / "Checkout button". Nueva prueba `lib/app-i18n-keys.test.ts`:
   - Revisa todas las claves literales `t('…')` de `components/app` en es y en, con plurales.
   - Revisa las claves que se arman con el tipo de herramienta, para todos los tipos.
   - Ya no falta ninguna. La paridad entre es y en ya la cubría `check-i18n-keys.mjs`.
3. **Botones encima del catálogo:** lo reproduje a 640 px. Causa: `.editor` tiene `overflow: hidden`, y como hijo de una columna flex de alto fijo se encogía por debajo de su contenido. Arreglo: `flex-shrink: 0` en `.editor` y `.panes`. Ahora la barra queda debajo del catálogo y del formulario.

## 5. Pruebas
| Qué | Resultado |
|---|---|
| `tsc --noEmit` en shared, api y web | OK |
| Lint de lo tocado (api y web) | OK. El lint completo tiene errores **anteriores** en otros archivos (8 de la API, 8 de la web), ninguno tocado aquí |
| `check-i18n-keys` | OK |
| Todas las pruebas de la web (60 archivos) | 360/360 |
| Todas las pruebas de la API sin base | 648 OK; 47 son de base y se saltan sin su variable |
| Shared | 33/33 |
| Con Postgres y Redis: `web79:db`, `partners:db`, `social-auth:db`, `web65:db`, `web78:db`, `signup-tz:db`, `welcome-survey:db` | 8, 19, 10, 25, 4, 3 y 7: todas OK |
| `next build` + `next start` | OK |

Pruebas nuevas:
- `apps/api/src/services/web79.test.ts` (`npm run test:web79` / `test:web79:db`). Cubre:
  - Nombre de ficha publicada, sin ficha y con ficha sin publicar.
  - No aprobado y suspendido, inexistente e inválido: misma respuesta y misma consulta.
  - Minúsculas y espacios.
  - Días desde la configuración.
  - El secreto del sitio y los límites.
  - Clic solo de aprobados.
  - Registro sin nombre de negocio atribuido al socio (la organización toma el nombre de la persona, con slug sin choques), y que un socio no aprobado no atribuye.
  - `source=partner_invite` en el estado de OAuth y en el registro pendiente de Google.
- `apps/web/lib/partner-invite.test.ts` (rutas, selector de idioma, lectura con secreto y caché, inválidos, días, validación del formulario y `revealMessage`), más `signup-tracking.test.ts` (Google → `flow: partner_invite`), `partnersFormat.test.ts` (enlace nuevo) y `app-i18n-keys.test.ts`. Corren con `npm run test:web79` en la web.

En el navegador (Chromium, local, con socios de prueba creados y borrados al final):
- Pill y nombre en las dos versiones de idioma; el selector conserva el código.
- Cookie y un clic con un código aprobado; nada con un código pendiente o inexistente.
- El cuerpo del registro lleva `ref` y no lleva nombre de negocio ni código promocional.
- Mensaje con foco en escritorio y teléfono.
- El sitio sin `?ref=`.

Lo que no pude probar en local:
- El registro real con correo de punta a punta desde el navegador, porque Turnstile en local tiene claves reales. Simulé la respuesta de la API en el navegador, y la atribución real con la base de datos la cubre `web79.test.ts`.
- El viaje completo por Google, que necesita credenciales. Está probado hasta el estado y el registro pendiente.

## Decisiones
- **Secreto entre sitio y API: `REVALIDATE_SECRET`.** Todas las visitas salen del servidor de Next con la misma IP, así que sin secreto el límite por IP lo compartirían todos.
- **Nombre de la organización = nombre de la persona** cuando el registro llega por la invitación. Se puede cambiar en Ajustes.
- **El botón "Empieza la prueba gratis" del header sigue yendo a `/register`.** Como hay cookie, esa persona también queda atribuida, pero el `sign_up` sale con `flow: normal`. Solo el formulario de la página manda `partner_invite`.
- **La pregunta de la comisión** nombra al socio cuando está aprobado; si no, dice "Un socio de GenSmart".
- **La barra de anuncio del sitio no aparece en esta página**, para no distraer del registro.
- **Archivos nuevos:** `lib/partner-invite.ts`, `components/site/invitation/*` (página, formulario, demo, video, comparación, barra fija, validación), `components/site/revealMessage.ts`, `apps/api/src/services/partner-invite.service.ts` y las pruebas. **Borrado:** `components/site/PartnerRefCapture/`. No hizo falta migración.

## Dudas
1. **Textos legales:** cambié la Política de cookies (es/en) y los Términos del programa de socios (es/en) para que hablen de la página de invitación y no de `?ref=`, pero **no cambié `lastUpdated` ni las versiones** (`PARTNER_TERMS_VERSION`). ¿Lo revisa alguien antes de publicar, y se sube la fecha y la versión?
2. **`REVALIDATE_SECRET` tiene que estar igual en la web y en la API en producción.** Si falta o no coincide, la página funciona con el límite de 60 por IP cada 10 minutos del servidor de Next. Con mucho tráfico se quedaría sin pill, sin cookie y sin clic hasta que pase la ventana.
3. **Cambios de días o de nombre:** pueden tardar hasta ~10 minutos en verse (5 minutos de caché del ajuste en la API más 5 de la página).
4. **En local con `next start`,** `NEXT_PUBLIC_API_URL=http://localhost:3000` no llega a la API (la reescritura `/api` es solo de desarrollo). Le pasa también al directorio de socios. En producción usa `https://api.gensmart.co`. Lo verifiqué con una build apuntando a `localhost:4000`.

## Pasos para probar en producción (socio "Prueba Socios GenSmart", código `SBVTKNPP2B`)
1. Antes del despliegue, confirmar que `REVALIDATE_SECRET` es el mismo en la web y en la API.
2. Admin › Socios › "Prueba Socios GenSmart": debe estar **aprobado**, y junto al código debe verse `https://www.gensmart.co/invitacion/SBVTKNPP2B`.
3. En una ventana privada, abrir `https://www.gensmart.co/invitacion/SBVTKNPP2B`:
   - Arriba del título: "<nombre> te invita a probar GenSmart". Es el nombre de su ficha si tiene una publicada; si no, "Prueba Socios GenSmart".
   - En el ticket: "Invitado por" y el código. Sin logo.
   - Las menciones de días dicen 15.
   - En DevTools › Application › Cookies aparece `gs_ref=SBVTKNPP2B`.
   - En Network sale un `POST /api/partners/click` (204).
   - Ver código fuente: `<meta name="robots" content="noindex, follow">` y sin `rel="canonical"`.
4. Cambiar a **EN** en el header: debe ir a `/en/invitation/SBVTKNPP2B` con la pill en inglés.
5. Probar `https://www.gensmart.co/invitacion/sbvt%20knpp2b`: debe verse igual.
6. Probar un código inventado (`https://www.gensmart.co/invitacion/ZZZZZZZZZZ`) y un texto cualquiera (`/invitacion/hola`): la página se ve sin pill, sin cookie y sin clic.
7. Crear una cuenta con un correo nuevo desde el formulario:
   - Aparece "Revisa tu correo" con el foco.
   - En GTM Preview / dataLayer: `sign_up` con `method: email`, `flow: partner_invite`.
   - Al confirmar el correo, en Admin › Socios, la organización aparece como referida de "Prueba Socios GenSmart".
8. Repetir en otra ventana privada con **Continuar con Google** y otro correo:
   - Se completa el registro en `/register/google`.
   - Al llegar al destino, `sign_up` sale con `method: google`, `flow: partner_invite`.
   - La organización queda referida.
9. `https://www.gensmart.co/?ref=SBVTKNPP2B` y `/register?ref=SBVTKNPP2B` en una ventana privada nueva: no deben crear la cookie `gs_ref`.
10. Panel del socio (Socios):
    - El enlace es `/invitacion/SBVTKNPP2B`; con EN cambia a `/en/invitation/…`.
    - El QR descargado abre esa página.
    - Los textos para copiar usan el enlace de su idioma.
11. Aprobar un socio de prueba: el correo "Socio aprobado" trae el enlace nuevo, en su idioma.
12. `/partners` en el teléfono: enviar el formulario con un error (por ejemplo, un correo que ya existe). La vista baja al mensaje, que queda visible bajo el header y con el foco.
13. Editor de un agente › Probar:
    - Un enlace en la respuesta se abre con un clic.
    - Herramientas › Agregar › "Botón con enlace": el placeholder del nombre dice "Botón de pago".
    - Con la ventana a ~640 px, "Cancelar" y "Guardar herramienta" quedan debajo del catálogo.
14. Confirmar que `https://www.gensmart.co/sitemap.xml` no tiene `invitacion` ni `invitation`.
