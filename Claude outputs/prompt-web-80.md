# web-80 · Un solo modelo de IA (Haiku 5.5), enlace del socio en /partner y arreglos pendientes

## Reglas
- Rama: `fix/web-80`, creada por Genner desde `main` actualizado (ya con web-79). Si el código no coincide con lo que dice este prompt, manda el código: verifica antes de cambiar.
- No ejecutes `git add/commit/merge/reset/checkout/stash/push` (tampoco `git stash`) ni toques producción. No imprimas `.env` ni claves.
- Textos en español y en inglés. Siguiente migración libre (la última es `106_…`): revisa el número antes de crearla.
- Revisa SEO, GEO e indexación en todo lo público que toques.
- Al terminar, escribe `Claude outputs/reporte-web-80.md`: qué cambiaste por punto, archivos, migraciones, pruebas, decisiones y dudas.

## 1. Modelos de IA: Haiku 5.5 como modelo de GenSmart (decisión de Genner y Nilson, 11 dic.)
Medido en producción: Claude Haiku 5.5 con caché cuesta ~0,13 centavos por respuesta en El Baulito (el agente que usa todas las herramientas) y responde bien en los 17 agentes probados. Sonnet 5 cuesta 25–40 veces más y no cabe en ningún plan; Haiku 4.5 ~10 veces más; GPT-4o es del orden de Sonnet.

Decisión:
1. **Se quitan de todos los planes:** `claude-sonnet-5` (y el Sonnet 4 viejo si sigue listado), `claude-haiku-4-5-20251001` y `gpt-4o`. **Tampoco con clave propia (BYO) en Enterprise**: un cliente con su propia clave no debe poder elegir un modelo que le genere costos altos. La lista de modelos permitidos es la misma con o sin clave propia.
2. **Quedan:** `claude-haiku-5-5` (por defecto y recomendado en todos los planes), y como alternativas baratas `gpt-4o-mini`, `z-ai/glm-4.6` y `deepseek/deepseek-v3.2`. Revisa `PLAN_LIMITS[*].allowedModels` en `packages/shared/src/constants/index.ts`, el catálogo de modelos de `apps/api/src/services/llm.service.ts` y cualquier otro lugar que liste modelos (editor del agente, asistente de creación, plantillas, Admin, precios en `llm-pricing.ts` pueden quedarse para calcular costos de lo histórico).
3. **El servidor rechaza** guardar o publicar un agente con un modelo que no esté permitido (ya lo hace por plan; que aplique a la lista nueva y también con BYO).
4. **Migración de datos** (idempotente, con conteo en el reporte): todo agente, versión publicada de agente (si guarda modelo), plantilla (`agent_templates.default_llm_model`) y cualquier otra fila con un modelo quitado pasa a `anthropic` / `claude-haiku-5-5`. Antes del despliegue Genner revisa en producción cuántos agentes de clientes quedan en esos modelos y los prueba en "Probar"; la migración cubre el resto. Que un agente con un modelo quitado **nunca deje de responder**: si en tiempo de ejecución el modelo guardado no está permitido, usar `claude-haiku-5-5` y registrar un aviso (sin datos del cliente).
5. **Plantillas:** las 5 que hoy proponen `claude-sonnet-5` en `apps/api/src/db/seeds/agent-templates.seed.ts` (Mastershop Dropshipper, WooCommerce Store Assistant, Tiendanube Store Assistant, Venndelo Dropshipper, Vendedor Dropi) y las que proponen `gpt-4o-mini` pasan a `claude-haiku-5-5` (Anthropic). La migración corrige las que ya están en la base.
6. **Selector de modelo en el editor:** solo los modelos permitidos, con Haiku 5.5 marcado como "Recomendado". Quita los textos de "Desde Starter/Pro" que ya no apliquen (si ningún modelo queda bloqueado por plan, no se muestra el bloqueo). Revisa los textos de ayuda.
7. **Sitio público y textos de planes:** si alguna página, tabla de planes, documentación o academia menciona Sonnet, Haiku 4.5, GPT-4o o "modelos avanzados en Pro/Enterprise", ajústalo a la decisión. Lista en el reporte cada texto cambiado. **No cambies textos legales**: la política de privacidad menciona "GPT-4o, GPT-4o mini" como proveedores; anótalo en el reporte como pendiente para Nilson.
8. Pruebas: lista de modelos por plan y con BYO; rechazo al guardar un modelo quitado; la migración pasa todo a Haiku 5.5 y es idempotente; un agente con modelo quitado responde con Haiku 5.5; plantillas nuevas y existentes en Haiku 5.5; selector.

## 2. Enlace del socio: `/partner/CODIGO` (pedido de Nilson)
1. La página de invitación de web-79 pasa a `https://www.gensmart.co/partner/CODIGO` (español) y `https://www.gensmart.co/en/partner/CODIGO` (inglés). Misma página, mismo comportamiento (nombre del socio, cookie `gs_ref`, clic, `noindex`, fuera del sitemap, código inválido sin atribución).
2. **Redirección permanente (301)** de `/invitacion/CODIGO` → `/partner/CODIGO` y de `/en/invitation/CODIGO` → `/en/partner/CODIGO`, conservando el código (para los enlaces y QR de prueba que ya circularon hoy). Que la redirección no cuente un clic de más (el clic lo cuenta la página final).
3. Que no choque con `/partners` (página del programa) ni con `/en/partners`, ni con `/partners/directory` y `/partners/terms`.
4. Actualiza todo lo que arma el enlace: `partnersFormat.ts`, panel del socio (con su selector Español/Inglés), QR, Admin › Socios, correo de aprobación (`emails/registry.ts`, `partner-status.ts`), `site-routes.ts` y `proxy.ts` si aplica.
5. Los ejemplos del enlace en los términos del programa de socios (`apps/web/content/legal/es/terminos-programa-de-socios.md` y `en/partner-program-terms.md`) cambian a `/partner/SU-CODIGO` y `/en/partner/YOUR-CODE`. Es solo el ejemplo (aprobado por Nilson, que pidió la ruta); no cambies versión ni fecha.
6. Pruebas: rutas nuevas en los dos idiomas, redirección 301 sin clic duplicado, enlaces y QR nuevos, sin conflictos con `/partners`.

## 3. Página del socio: el botón del encabezado
- En la página del socio, el botón "Empieza la prueba gratis" del encabezado lleva a `/register` y saca al visitante de la invitación. En esa página debe bajar al formulario (`#crear`), como "Crear mi cuenta" (en las dos versiones de idioma). En el resto del sitio sigue igual.

## Verificación final
- `tsc --noEmit` en los tres paquetes, lint de lo tocado y todas las pruebas, también las de base de datos con Postgres y Redis levantados (`docker compose up -d`, `npm run db:migrate`).
- En el reporte: pasos para que Genner lo pruebe en producción (selector de modelo en una cuenta Solo y en una Pro, un agente de prueba en Haiku 5.5, `/partner/SBVTKNPP2B` y la redirección desde `/invitacion/SBVTKNPP2B`).
