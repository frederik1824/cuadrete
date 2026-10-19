# CUÁDRATE — Registro de cambios de identidad

Rama: `feature/cuadrate-branding` (desde `e11e06a`, etiqueta `PRE-CUADRATE-BRANDING`). Sin merge ni despliegue. Restauración: `CUADRATE_RESTORE.md`. Guía: `CUADRATE_BRAND_GUIDELINES.md`.

## Hallazgo de la auditoría
No existía ninguna referencia a "VAREQIS" en el repositorio. La marca visible hasta ahora era **Devs_ERP** (más "DEVSERP" en el login), por lo que el cambio fue Devs_ERP → CUÁDRATE en la capa de presentación.

## Recursos creados
- `client/public/brand/cuadrate/`: 13 SVG (isotipo claro/oscuro/mono, logotipo horizontal y vertical claro/oscuro, mono, compacto claro/oscuro, favicon, icono de app, icono maskable) y PNG (favicon-32, apple-touch-icon, icon-192, icon-512, icon-512-maskable, og-image).
- `client/public/manifest.webmanifest`; `client/src/components/Brand.tsx` (`CuadrateLogo`, `CuadrateMark`).
- `client/public/brand/icon.svg` e `icon-light.svg` ahora contienen el isotipo CUÁDRATE (los usa el POS).
- Documentos: `CUADRATE_RESTORE.md`, `CUADRATE_BRAND_GUIDELINES.md`, este archivo. Capturas en `docs/branding/before|after` y `assets-sheet.png`.

## Archivos modificados
- **Tokens y estilos:** `client/src/styles.css` (paleta `--cq-*`, remapeo de `--brand/--primary/--accent/--link`, neutrales, sombras, modo oscuro, bloque de marca y microinteracciones), `tours/tour.css`, `pages/landing.css`.
- **Marca en pantalla:** `index.html` (título, descripción, favicon, manifest, Open Graph, theme-color), `Auth.tsx` (login y registro: logotipo con entrada animada, crédito DevsDesign), `Layout.tsx` (sidebar: logotipo CUÁDRATE y pie "CUÁDRATE ERP · Desarrollado por DevsDesign"), `Landing.tsx` (logotipo y textos).
- **Textos/colores sueltos:** `Dashboard, Onboarding, Banks, EcfWizard, Payments, Profile, SettingsExtra, Reports, Settings, Items, Accounting, Plan, Contacts` (nombre del producto y azules antiguos → tokens/derivados).
- **Servidor (solo texto de presentación):** asuntos de correo de plataforma (verificación, restablecer contraseña, invitación, pruebas), pie de los correos de plataforma, etiqueta del emisor 2FA (`CUÁDRATE`, solo para altas nuevas; los códigos ya enrolados siguen funcionando), `Author` por defecto del PDF de recibo.

## Referencias conservadas a propósito
- `server/legal/entity.json` → `"PRODUCTO": "Devs_ERP"`: datos jurídicos; cambiarlo altera el texto de los documentos legales (y puede exigir nueva aceptación). Requiere revisión del abogado.
- `ECF_SOFTWARE_NAME` (`ecf-wizard.js`) y `ecf-receiver.js`: nombre del software ante la DGII; no se toca.
- `Docs.tsx` color `#002D5D` por defecto de plantillas: es el color de los documentos de las empresas cliente.
- Nombres de tablas, rutas, claves `devs_erp_token`, `devs_erp.db`, variables de entorno: compatibilidad.
- `client/public/logo.*`, `brand/logo*.png`: logotipos de DevsDesign (se sigue usando `logo-devsdesign.png` como crédito corporativo).
- `client/src/pages/Pos.tsx` líneas ~184-185 (`alt="Devs_ERP"` y texto de respaldo `'Devs_ERP'` del nombre de empresa): el archivo tiene cambios ajenos sin confirmar; se dejó intacto para no mezclarlos. El icono del POS ya muestra el isotipo nuevo.
- Comentarios internos del código y documentos históricos en `docs/`.

## Pruebas ejecutadas
- Servidor: `npm test` → 87/87. `tsc -b` y `vite build` sin errores.
- Navegador (Playwright, servidor demo :4800): login, registro, tablero, facturas, formulario Nueva factura, POS y su modal de reporte, Landing (planes y pie), tablero en modo oscuro, móvil 390 px. Títulos de pestaña "CUÁDRATE — Tu negocio al día". **Consola: sin errores.**
- Contraste (WCAG) calculado para los pares de color clave: todos AA para texto (ver guía).
- Funcionalidad: no se tocó lógica, cálculos, API, roles ni base de datos.

## Limitaciones
- El nombre en los SVG estáticos es texto (no trazos); para impresión, convertir con la fuente definitiva.
- El turquesa puro sobre blanco no cumple contraste para texto; los textos usan `--cq-turquoise-700`.
- Captura "antes" de la Landing no disponible (la ruta usada era incorrecta); sí hay "después".
- Auditoría de accesibilidad automática (axe) no ejecutada; solo contraste y foco visible revisados.
- Pendiente: `Pos.tsx` (arriba), revisión legal de textos que mencionan el producto, nombre y marca ante ONAPI, dominio.


## Actualización (16/10/2026, tras autorización)
- Manrope descargada de Google Fonts (latin y latin-ext, ~40 KB) y autoalojada; aplicada a h1–h3 y a la marca.
- Servidor oficial :4000 reconstruido y reiniciado con esta rama (respaldo previo: `server/devs_erp.db.bak-20261016-1809-pre-cuadrate`). La compilación incluye los cambios sin confirmar de `Pos.tsx` presentes en el árbol de trabajo.
