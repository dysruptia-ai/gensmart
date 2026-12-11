---
id: cookies
slug: politica-de-cookies
title: Política de cookies
description: "Las cookies que usa GenSmart (las necesarias y, solo con su permiso, las de analítica de Google Analytics y las de publicidad de Google Ads y Meta), lo que guardamos en el almacenamiento local de su navegador y cómo cambiar su elección."
lastUpdated: "2026-12-10"
---

# Política de cookies

**Fecha de entrada en vigor:** 25 de noviembre de 2026

**Última actualización:** 10 de diciembre de 2026

Esta Política de cookies explica cómo Dysruptia LLC ("nosotros", "nos", "nuestro") usa las cookies y tecnologías similares, como el almacenamiento local de su navegador, en GenSmart (www.gensmart.co).

## ¿Qué son las cookies?

Las cookies son pequeños archivos de texto que su navegador web guarda en su dispositivo. Se usan ampliamente para que los sitios web funcionen de manera eficiente y para dar información a quienes los operan. El almacenamiento local es una tecnología similar: guarda pequeños datos en su navegador, pero, a diferencia de las cookies, esos datos no se envían al servidor con cada solicitud.

## Cookies que usamos

GenSmart usa **cookies necesarias**, sin las que el sitio y la plataforma no funcionan, y, **solo si usted lo acepta**, cookies de **analítica** de Google y de **publicidad** de Google y Meta. La primera vez que visita GenSmart le preguntamos qué acepta; hasta que responda, y si las rechaza, no se carga nada de Google Analytics, Google Ads ni Meta.

### Necesarias (siempre activas)

| Cookie          | Finalidad                                                                                                                   | Tipo                                                                           | Duración |
|-----------------|-----------------------------------------------------------------------------------------------------------------------------|--------------------------------------------------------------------------------|----------|
| `refresh_token` | Autenticación: mantiene su sesión iniciada                                                                                  | HttpOnly, Secure, SameSite=None, compartida con los subdominios de gensmart.co | 7 días   |
| `gs_consent`    | Guarda las cookies que usted aceptó o rechazó y la versión de esta política que vio                                         | Primera parte, SameSite=Lax, Secure                                            | 180 días |
| `gs_ref`        | Programa de socios: recuerda el código del último enlace de socio con el que llegó, para atribuirle su registro a ese socio | Primera parte, SameSite=Lax, Secure                                            | 400 días |

- **refresh_token:** esta cookie se crea cuando usted inicia sesión en GenSmart. Sirve para mantener su sesión autenticada y emitir nuevos tokens de acceso. Esta cookie es:
  - **HttpOnly:** JavaScript no puede acceder a ella, lo que protege contra ataques XSS.
  - **Secure:** solo se transmite por conexiones HTTPS.
  - **Compartida solo con los subdominios de gensmart.co:** para que la aplicación y nuestra API, que funcionan en subdominios distintos, mantengan su sesión. No se envía a ningún otro sitio.
  - Se rota automáticamente en cada uso, como seguridad adicional.
- **gs_consent:** solo guarda su elección (por ejemplo, "analítica sí, publicidad no") y la fecha de esta política. Si cambiamos la política, le volvemos a preguntar.
- **gs_ref:** solo existe si usted llegó por el enlace de un socio de GenSmart (su página de invitación). Guarda el código del socio, no datos suyos. El último enlace reemplaza al anterior.

### Analítica (solo con su consentimiento)

Usamos **Google Analytics 4**, cargado mediante **Google Tag Manager**, ambos de Google LLC, para saber cuántas personas visitan cada página y qué pasos completan (por ejemplo, crear una cuenta o elegir un plan). A Google Analytics nunca le enviamos su correo, su nombre, su teléfono ni lo que usted escribe. (Su correo y su teléfono cifrados solo pueden ir a Google Ads, y solo si usted acepta la publicidad: consulte "Publicidad".) Estas cookies solo se crean después de que usted acepta la analítica:

| Cookie     | Finalidad                                                      | Duración |
|------------|----------------------------------------------------------------|----------|
| `_ga`      | Distinguir a un visitante de otro (un identificador aleatorio) | 2 años   |
| `_ga_<id>` | Mantener el estado de la sesión de ese visitante               | 2 años   |

Si usted aceptó la analítica, cuando crea su cuenta o inicia un pago guardamos en la cuenta de su organización el identificador de la cookie `_ga` (solo ese número aleatorio, nada más de la cookie). Nuestros servidores lo usan para informar a Google Analytics de los pagos del plan, incluidas las renovaciones: importe, moneda, plan e identificador de la factura. Nunca su correo, su nombre ni los datos de su tarjeta.

Fuente: [Uso de cookies de Google Analytics en sitios web](https://support.google.com/analytics/answer/11397207) y [Cómo usa Google las cookies](https://policies.google.com/technologies/cookies). Google trata estos datos según su [política de privacidad](https://policies.google.com/privacy).

### Publicidad (solo con su consentimiento)

Si usted acepta las cookies de publicidad, usamos:

- **Google Ads** (Google LLC): para medir si nuestros anuncios llevan a crear cuentas o a contratar planes (conversiones) y para mostrar anuncios de GenSmart a quienes visitaron nuestro sitio (remarketing y audiencias).
- **Conversiones mejoradas de Google Ads:** si usted acepta la publicidad y crea una cuenta, Google Ads puede recibir su correo electrónico y, si lo indicó, su teléfono, **cifrados con hash (SHA-256)**, para relacionar la conversión con el anuncio. Google no recibe su correo ni su teléfono en texto legible.
- **Píxel de Meta** (Meta Platforms, Inc.): para medir nuestros anuncios en Facebook e Instagram y, más adelante, para mostrar anuncios de GenSmart a quienes visitaron nuestro sitio.

Estas cookies solo se crean después de que usted acepta la publicidad:

| Cookie    | Proveedor | Finalidad                                                         | Duración |
|-----------|-----------|-------------------------------------------------------------------|----------|
| `_gcl_au` | Google    | Relacionar visitas y conversiones con nuestros anuncios           | 90 días  |
| `_gcl_aw` | Google    | Guardar el identificador del clic en un anuncio de Google         | 90 días  |
| `_gcl_dc` | Google    | Guardar el identificador del clic en campañas de Google           | 90 días  |
| `_fbp`    | Meta      | Distinguir un navegador de otro para medir nuestros anuncios      | 90 días  |
| `_fbc`    | Meta      | Guardar el identificador del clic en un anuncio de Meta           | 90 días  |

Google y Meta también pueden usar sus propias cookies en sus dominios (por ejemplo, doubleclick.net o facebook.com), según sus políticas: la [política de privacidad de Google](https://policies.google.com/privacy) y la [política de privacidad de Meta](https://www.facebook.com/privacy/policy/).

Fuente: [Cookies que usa Google para publicidad](https://business.safety.google/adscookies/), [Acerca de las conversiones mejoradas de Google Ads](https://support.google.com/google-ads/answer/9888656) y [los parámetros `fbp` y `fbc` de Meta](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc/).

## Cómo cambiar su elección

Puede cambiar o retirar su consentimiento cuando quiera desde **"Preferencias de cookies"**, en el pie de página del sitio o en el menú de su cuenta dentro de la plataforma. Si retira el consentimiento de la analítica, dejamos de usar Google Analytics, borramos sus cookies `_ga` de este sitio, borramos de su cuenta el identificador guardado y dejamos de enviar sus pagos. Si lo retira sin haber iniciado sesión, el identificador de su cuenta se borra la próxima vez que entre a la plataforma. Si retira el consentimiento de la publicidad, dejamos de cargar Google Ads y el píxel de Meta y borramos de este sitio las cookies `_gcl_au`, `_gcl_aw`, `_gcl_dc`, `_fbp` y `_fbc`. Lo que Google o Meta ya recibieron queda según sus políticas.

## Almacenamiento local en nuestro sitio

Nuestro sitio público guarda estas preferencias en el almacenamiento local de su navegador. Se quedan en su dispositivo y no las usamos para hacerle seguimiento:

| Clave                                           | Finalidad                                                                                                                                     |
|-------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------|
| `gs_language`                                   | Recuerda el idioma que eligió                                                                                                                 |
| `gs_lang_hint_dismissed`                        | Recuerda que cerró la sugerencia de cambiar de idioma                                                                                         |
| `gs-docs-theme`                                 | Recuerda el tema claro u oscuro que eligió en las guías de ayuda                                                                              |
| `gs-academy-progress` y `gs-academy-{courseId}` | Guardan su avance en los cursos de GenSmart Academy                                                                                           |
| `gs_purchase_tracked`                           | En la plataforma, evita contar dos veces el mismo pago en la analítica (guarda el identificador de la sesión de pago de Stripe, no sus datos) |

## Widget web

El widget web de GenSmart (insertado en los sitios web de sus clientes) usa **localStorage** (no cookies) para mantener las sesiones de chat:

- `gs_widget_session_{agentId}`: guarda el ID de la sesión de la conversación.
- `gs_widget_msgs_{agentId}`: guarda en caché los mensajes recientes para que carguen más rápido.

Estos datos se guardan en el navegador del usuario final y no se transmiten a ningún tercero.

Por defecto, antes del primer mensaje, el widget muestra un aviso que indica que la persona conversa con una inteligencia artificial, que la conversación se guarda y que la procesan proveedores externos, con un enlace a nuestra Política de privacidad y, si el cliente la configuró, a la suya. Este aviso no depende de las preferencias de cookies. El cliente puede desactivarlo en la configuración del widget; en ese caso, es el cliente quien debe informarle de todo esto por otro medio antes de su primer mensaje.

## Contenido de terceros

Algunas funciones cargan contenido de terceros, que pueden usar sus propias cookies o tecnologías similares según sus propias políticas:

- **Cloudflare Turnstile:** protege nuestros formularios contra el spam. Procesa datos técnicos de su navegador para distinguir a las personas de los bots. Consulte la [política de privacidad de Cloudflare](https://www.cloudflare.com/privacypolicy/).
- **Videos de YouTube:** algunas guías de ayuda incluyen videos. El reproductor se carga en el modo de privacidad mejorada de YouTube y solo después de que usted hace clic en reproducir; hasta entonces, no se carga nada de YouTube. Consulte la [política de privacidad de Google](https://policies.google.com/privacy).

## Lo que NO usamos

- Ninguna cookie de analítica ni de publicidad sin su consentimiento
- Ninguna cookie de terceros, salvo las de Google Analytics, Google Ads y Meta cuando usted las acepta y las que pueda crear el contenido de terceros una vez que usted decide cargarlo (consulte la sección anterior)
- No vendemos sus datos

## Cómo administrar las cookies y el almacenamiento local

Usted puede administrar o eliminar las cookies y el almacenamiento local desde la configuración de su navegador:

- **Chrome:** Configuración > Privacidad y seguridad > Cookies
- **Firefox:** Ajustes > Privacidad y seguridad > Cookies
- **Safari:** Preferencias > Privacidad > Cookies
- **Edge:** Configuración > Privacidad > Cookies

Nota: si elimina la cookie `refresh_token`, se cerrará su sesión en GenSmart. Si elimina `gs_consent`, le volveremos a preguntar qué cookies acepta. Si elimina el almacenamiento local, se restablecen sus preferencias y su avance en los cursos.

## Cambios en esta política

Podemos actualizar esta Política de cookies si incorporamos cookies nuevas o cambiamos el uso de las existentes. Los cambios se indicarán en esta página con una nueva fecha de "Última actualización".

## Idioma

Esta Política de cookies está redactada en inglés. Podemos ofrecer traducciones para su comodidad. Si hay algún conflicto o inconsistencia entre la versión en inglés y una traducción, prevalece la versión en inglés.

## Contacto

Si tiene preguntas sobre nuestro uso de las cookies:

- **Correo electrónico:** privacy@gensmart.co
- **Empresa:** Dysruptia LLC
- **Sitio web:** [www.gensmart.co](https://www.gensmart.co)
