# Checklist de salida a producción — reseñas dinámicas + inteligencia de clientes

Candidato verificado: rama `verify/release-candidate` (integra `feature/cuadrate-simple-advanced` con reseñas, landing y analítica).
Esta lista NO despliega nada: marca lo verificado y lo que debe decidir o hacer una persona.

## Verificado en el candidato (20/10/2026)
- [x] Suite del servidor: 141 pruebas, 0 fallos (3 corridas); `tsc -b` y compilación del cliente sin errores.
- [x] Migración sobre una base con el esquema anterior (75 tablas → 91): datos, facturas y asientos intactos, `integrity_check` ok,
  `foreign_key_check` sin filas, y el arranque repetido es idempotente.
- [x] Arranque en modo producción (`NODE_ENV=production` con la configuración obligatoria) y cabeceras de seguridad (CSP, nosniff, DENY).
- [x] Todas las rutas nuevas responden 401 sin sesión; las de plataforma exigen superadmin + 2FA.
- [x] Instalación limpia con `npm ci` y servidor operativo con `compression` 1.8.2.
- [x] Navegador (escritorio, móvil 390 px, oscuro): reseñas de extremo a extremo, portal de inteligencia (7 pestañas), ficha de salud,
  seguimiento con baja, guía de inicio, recursos y configuración; recorrido de 30 rutas de la app y del portal sin errores de consola.
- [x] Landing: sin imágenes rotas, sin errores, sin desborde horizontal (corregido uno de 10 px), límites del plan Gratis coinciden con la base.
- [x] `npm audit` de producción: se corrigió `compression` (alto). Siguen aceptados y documentados `node-forge` (alto, sin parche; solo se usa para firmar)
  y `react-router` (moderado; ver `docs/SEGURIDAD_DEPENDENCIAS.md`).

## Antes de desplegar (decisión o acción humana)
- [ ] **Revisión legal** de los textos obligatorios (términos, privacidad —incluye la cláusula de reseñas—, tratamiento de datos). No activar
  `LEGAL_ENFORCE_FINAL` ni registrar clientes reales sin ella (ver `docs/DESPLIEGUE_DOKPLOY.md`).
- [ ] **Respaldo de la base de datos de producción** y comprobar que se puede restaurar.
- [ ] Confirmar variables de producción: `APP_URL` (el enlace de baja de los mensajes se construye con ella), `PLATFORM_ADMIN_EMAILS`,
  `TRUST_PROXY`, `REQUIRE_EMAIL_VERIFICATION=1`, claves de cifrado y SMTP real.
- [ ] Probar **un envío real por SMTP** (verificación de correo y un mensaje de seguimiento a una cuenta propia, incluido el enlace de baja).
- [ ] Sincronizar el candidato al repositorio limpio de despliegue (sin `audit/screenshots`, `docs/auditoria` ni copias `*.bak`),
  hacer `git push` y pulsar *Deploy* en Dokploy.

## Inmediatamente después de desplegar
1. Entrar como superadmin (2FA) → Plataforma → Inteligencia de clientes → **Reconstruir histórico** y luego **Reevaluar ahora**.
   El histórico NO se reconstruye solo; sin este paso los clientes existentes aparecen como «nuevos». El día del despliegue puede quedar
   parcialmente fuera del histórico reconstruido (la instrumentación en vivo empieza ese día).
2. Pulsar **Medir ahora** en la pestaña Recursos.
3. Humo: landing (sin reseñas debe verse la invitación «Sé el primero…»), registro, inicio de sesión, crear una factura, POS, `/resena`.
4. Esperado: las cuentas con más de 7 días y actividad real verán la invitación a dejar una reseña en la campanita.
5. Revisar la bitácora de plataforma y los logs del servidor durante la primera hora.

## Reversión
Las tablas nuevas son aditivas; volver a la versión anterior es redesplegar el commit previo (las tablas extra quedan sin uso y sin riesgo).
Si hubiera que restaurar datos, usar el respaldo previo al despliegue. No hay cambios destructivos en tablas de negocio.

## Riesgos conocidos y aceptados
- El `compression` anterior (1.8.1) tenía un aviso alto de denegación de servicio; el candidato ya usa 1.8.2.
- Los números de analítica con datos reales no se han visto aún; las conversiones son fiables solo con ≥ 30 días de histórico instrumentado.
