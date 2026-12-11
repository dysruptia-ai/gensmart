# web-78 · Pruebas locales con base de datos (antes de fusionar)

## Reglas
- Rama: `fix/web-78` (la que ya tiene los cambios de web-78). No cambies de rama.
- No ejecutes `git add/commit/merge/reset/checkout/stash/push`. No toques producción ni el `.env` de producción; no imprimas claves.
- Todo es **local**: Postgres y Redis del `docker compose` del repo y la base de desarrollo. Si la base local tiene datos que no son de prueba, no los borres; si hace falta una base limpia, crea una aparte (por ejemplo `gensmart_test_web78`) y dilo en el reporte.
- Si una prueba falla por un error del código de web-78, **arréglalo** y vuelve a correr todo. Si falla por algo que no es de web-78, no lo toques: anótalo.
- Al terminar, agrega al final de `Claude outputs/reporte-web-78.md` una sección **"Pruebas locales con base de datos"** con los comandos, los resultados y lo que arreglaste.

## Pasos
1. Levanta los servicios: `docker compose up -d`. Espera a que Postgres y Redis estén listos (revisa con `docker compose ps` o `pg_isready`).
2. Migraciones: `npm run db:migrate`. Deben aplicarse **105** (`agent-templates-contact-variables`) y **106** (`partner-codes-random`) sin errores.
3. Prueba de la 106 con datos parecidos a producción, antes o en una base aparte:
   1. Inserta 2 socios de prueba con el formato viejo (por ejemplo `GENNER-3Y2` y `PRUEBA-JVL`), con lo mínimo que exija la tabla `partners`, y si aplica un clic y una comisión asociados.
   2. Corre la 106 (o vuelve a correr las migraciones desde antes de la 106 si la herramienta lo permite; si no, ejecuta el `Up` del archivo en una transacción sobre esa base).
   3. Comprueba: los 2 socios quedaron con códigos de 10 caracteres del alfabeto `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, distintos entre sí; el `CHECK` nuevo existe; un `INSERT` o `UPDATE` con `GENNER-3Y2` falla; los clics y comisiones siguen apuntando al mismo socio.
   4. Prueba el `Down` y vuelve a aplicar el `Up` (si la herramienta de migraciones lo permite).
4. Prueba de la 105:
   1. Comprueba que las plantillas tienen nombre, correo y teléfono, sin duplicados, en el idioma de cada plantilla.
   2. Córrela una segunda vez (el `Up` del archivo directo) y comprueba que **no** se duplica nada.
   3. Corre el seed de plantillas si existe un comando para eso y vuelve a comprobar que no hay duplicados.
5. Pruebas con base: `npm run test:web78:db`. Todas en verde.
6. Pruebas que fallaban por no tener base: `test:training` y `test:contacts-today` de `apps/api`. Córrelas ahora con Postgres y Redis levantados.
7. Corre de nuevo, en los tres paquetes: `tsc --noEmit`, las pruebas de `packages/shared`, las `test:*` de `apps/web` y las de `apps/api`. Todo en verde.
8. Opcional, si es rápido: levanta la API y la web en local y comprueba a mano que en un agente nuevo aparecen los tres datos de contacto y que el formulario de "Botón con enlace" rechaza `http://ejemplo.com` y acepta `baulito.co`.
9. Al final, `docker compose` puede quedar arriba; no borres volúmenes.

## Resumen para Genner
Al terminar, escribe en el chat (en español, corto): qué pasó en cada paso (✓ o ✗), qué arreglaste si hubo algo, y si la rama está lista para commit y despliegue.
