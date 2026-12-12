# web-81b · Arreglos de la corrida B del pentest (autenticada, 12 dic.)

## Reglas
- Misma rama `fix/web-81`, **después** de terminar web-81 (si web-81 sigue en curso, termínalo primero). Mismas reglas que web-81: sin git, sin producción, sin imprimir claves. No se despliega hasta que Genner lo indique.
- Si el código no coincide con lo que dice este prompt, manda el código: verifica antes de cambiar.
- Al terminar, agrega una sección "web-81b" a `Claude outputs/reporte-web-81.md`.
- Informe de la corrida B: `~/strix_runs/strix_runs/www-gensmart-co_085a/penetration_test_report.md` y `vulnerabilities/*.md` (no copies tokens ni contraseñas al reporte).

## 1. El cierre de sesión no invalida el token de acceso (vuln-0001, media)
Hoy `POST /api/auth/logout` revoca el refresh token (con detección de reuso, bien hecho), pero el access token JWT (HS256, 15 minutos) sigue sirviendo hasta que vence.
- Arreglo: el access token lleva un identificador de sesión (`sid`, por ejemplo la familia del refresh token ya existente). El logout marca ese `sid` como revocado en Redis con TTL igual a la vida máxima del access token (15 minutos), y `requireAuth` rechaza con 401 un token cuyo `sid` esté revocado. Lo mismo al detectar reuso de refresh (`TOKEN_REUSE`): revocar la sesión completa.
- Si Redis no responde, no tumbar la API: registrar el error y dejar pasar (fail-open documentado) o rechazar (fail-closed); elige y justifícalo en el reporte. Recomendación: fail-open con aviso en el log, porque el token igual vence en 15 minutos.
- Revisa también cambiar contraseña y "quitar a una persona del equipo": deben revocar sus sesiones (si ya lo hacen con otro mecanismo, documéntalo).
- Pruebas: logout → el mismo access token responde 401; otra sesión del mismo usuario en otro equipo sigue funcionando; reuso de refresh revoca la sesión.

## 2. Plan Solo puede guardar `webConfig.voiceMessages` / `imageVision` (vuln-0002, media → en la práctica baja)
Verificado en el código: los canales (widget, WhatsApp, Instagram, Messenger, Telegram, correo y la Bandeja) deciden por los límites del plan, no por esos flags, así que hoy no hay uso real sin pagar. Aun así el servidor no debe guardar algo que el plan no permite.
- Arreglo: en crear y actualizar agente, si el plan no incluye `voiceMessages` o `imageVision`, guardar esos flags en `false` (mismo criterio que `maxTokens`/`contextWindowMessages`, que ya se ajustan al plan), sin romper el guardado del resto. Revisa también la restauración de versiones y crear desde plantilla.
- Migración opcional (idempotente) que ponga en `false` esos flags en agentes de organizaciones cuyo plan no los incluye (cuéntalos en el reporte).
- Pruebas: PUT desde Solo con los flags en true → se guardan en false; desde Pro se respetan.

## 3. Permisos de organización
1. `DELETE /api/organization/analytics-id` responde 204 a un Miembro. Exigir rol Dueño o Administrador (403 para Miembro), igual que el resto de ajustes de la organización.
2. `PUT /api/organization`: si el cuerpo trae un `id` distinto de la organización del token, rechazar con 400 (hoy se ignora, pero es ambiguo). Revisa que ningún otro endpoint use un `organizationId` del cuerpo en vez del token.
3. Pruebas de los dos.

## 4. Botón con enlace: lo que se muestra al dueño
- Strix señaló que `allowedLinks` acepta comodines (`*.dominio`) y dominios en punycode. Es configuración del propio dueño (no un riesgo para otros clientes), así que no se restringe. Mejora: en el editor, mostrar cada dominio en su forma legible (Unicode) junto a la escrita, y avisar si un dominio usa letras de otro alfabeto (posible dominio que imita a otro).

## 5. Texto libre: escapar en todo lo que no es React
- La API guarda texto tal cual (nombres, prompts, notas, `webConfig`), y el panel y el widget lo muestran escapado (React). **No sanitizar al guardar** (rompería contenido legítimo).
- Revisa los consumidores que no son React y asegúrate de que escapan: plantillas de correo (`apps/api/src/emails/**`: nombres de organización, agente, contacto, socio, notas), cualquier HTML armado en el servidor, el `llms.txt` o páginas generadas, y textos que salen hacia WhatsApp o Telegram con formato. Agrega pruebas con un nombre como `<img src=x onerror=alert(1)>`.
- Exportación ICS: no hace falta prefijo contra fórmulas (los calendarios no ejecutan fórmulas); solo confirma que se escapan `,`, `;`, `\` y saltos de línea según el estándar.

## 6. Límite de intentos en el login de la API
- Strix sugiere limitar intentos al llamar `/api/auth/login` directamente (Turnstile solo protege los formularios). Verifica el limitador actual del login; si no existe un límite por correo además de por IP, agrégalo (por ejemplo 10 intentos fallidos por correo cada 15 minutos, con la misma respuesta que una contraseña incorrecta para no revelar si el correo existe). Pruebas.

## 7. Webhooks: firma inválida
- Comprueba que existan pruebas automáticas que envíen una firma inválida a los webhooks entrantes (Stripe, Meta/WhatsApp e Instagram/Messenger, Telegram) y esperen 401/403 sin efectos. Si falta alguna, agrégala.

## 8. Ya verificado, sin cambios
- `PUT /api/notifications/:id/read` filtra por `user_id`: con un id ajeno no cambia nada (responde 200 sin efecto). Opcional: responder 404 si no se actualizó ninguna fila; decide y documéntalo.
- Borrado de citas (marcan `cancelled`) y avatares huérfanos: no es seguridad; queda fuera.

## Verificación final
- `tsc --noEmit` en los tres paquetes, lint de lo tocado y todas las pruebas (con Postgres y Redis).
- En el reporte: pasos para verificar en producción con las cuentas Pentest A y B (logout invalida el token, flags de Solo en false, Miembro sin permiso en analytics-id).
