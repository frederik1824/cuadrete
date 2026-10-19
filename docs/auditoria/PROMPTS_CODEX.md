# Prompts para Codex

Cada prompt es autocontenido. Se entrega vía subagente `codex:codex-rescue` (con escritura) o pegado en una sesión de Codex. **Reglas comunes a todos:**

- Proyecto: `~/Downloads/Desarrollo/Devs_ERP` (Express 5 + `node:sqlite` en `server/`, React 18 + Vite + TypeScript en `client/`). Lee `README.md` y [`AUDITORIA_UI_UX_ERP.md`](AUDITORIA_UI_UX_ERP.md) antes de empezar.
- Trabaja en tu **worktree/rama indicada**; **no hagas commit** salvo que se te pida; no hagas push.
- No cambies contratos de API, cálculos ni lógica de negocio. No agregues dependencias npm.
- No uses el puerto 4000 ni `server/devs_erp.db`. Para probar: `PORT=4200 DB_PATH=/tmp/x.db node src/index.js`.
- Estilo del código: legible, una instrucción por línea, comentarios breves en español, mensajes al usuario en español. **Prohibido** código en una sola línea larga.
- Al terminar, informa: archivos cambiados, decisiones, salida real de `cd server && npm test` y `cd client && npx tsc -b`, y lo que no hiciste.

---

## C-1 · Seguridad de sesiones y seed demo (COR-01, COR-02, COR-03)

**Contexto:** la auditoría confirmó que (a) 8 logins fallidos seguidos devuelven 401 sin bloqueo, (b) las sesiones nunca vencen, (c) `seedDemo` crea contactos con RNC/cédula que el validador de `server/src/dgii.js` rechaza, impidiendo facturar B01 en empresas demo.

**Objetivo:**
1. **Seed:** en `server/src/db.js` (`seedDemo`) usar datos de demostración que no correspondan a personas ni empresas reales; no crear identificaciones válidas de terceros.
2. **Límite de intentos:** en `server/src/routes/auth.js`, tras 5 fallos en 10 min para el mismo correo (o IP), responder `429` con `{error: "Demasiados intentos. Intenta de nuevo en X minutos."}` y cabecera `Retry-After`. Un login correcto reinicia el contador. Implementación en memoria con limpieza periódica (sin dependencias).
3. **Vencimiento:** añadir `sessions.expires_at` con `addColumn` (sesiones existentes: ahora + 12 h), vigencia 12 h renovable en cada petición, `requireAuth` responde 401 con el mensaje existente si venció; limpiar vencidas al arrancar.

**Archivos permitidos:** `server/src/db.js`, `server/src/routes/auth.js`, `server/src/index.js` (solo si es imprescindible), `server/test/*.test.js` (nuevos).
**Restricciones:** no tocar `client/`; no cambiar la forma de las respuestas de login existentes; el `requireAuth` actual debe seguir sirviendo a los tests de POS (`server/test/pos.test.js` inserta sesiones directamente: haz que una sesión sin `expires_at` NO falle, o actualiza el test de forma mínima).
**Evidencia:** barrido de auditoría — 8×`POST /api/auth/login` mala clave = 8×401; `seedDemo` + factura B01 = error "RNC/Cédula … no es válido".
**Resultado esperado y aceptación:** 6.º intento → 429; login correcto reinicia; sesión vencida → 401; empresa `demo:true` factura B01 a todos sus clientes con 201.
**Pruebas obligatorias:** `server/test/security.test.js` con los tres casos + el seed; `npm test` completo en verde.

---

## C-2 · Etiquetas accesibles, autocomplete y tabla de usuarios (COR-06, COR-07)

**Contexto:** ~50 % de los campos visibles carecen de `<label>`/`aria-label` (p. ej. nueva factura 7/16, factura proveedor 8/14, filtros de fecha y buscadores de listados 2/4). El login no tiene `autocomplete`. `/pos` no tiene `<h1>`. La tabla de Configuración → Usuarios desborda 164 px a 375 px.

**Objetivo:**
- Todo `input/select/textarea` visible debe tener `<label>`, `aria-label` o `aria-labelledby` (usa el componente `Field` donde ya aplica; en filtros y buscadores añade `aria-label` descriptivo en español, p. ej. "Fecha desde", "Buscar por número, NCF o contacto").
- `Auth.tsx`: `autoComplete="email"`, `"current-password"` (login) y `"new-password"` (registro).
- `Pos.tsx`: añadir un `<h1>` accesible (`className="sr-only"`: **pide a Claude** la clase `.sr-only` si no existe; mientras tanto usa `style` en línea mínimo).
- `Settings.tsx` (`UsersTab`): envolver la tabla en `<div className="table-wrap">` para que el scroll sea interno.

**Archivos permitidos:** `client/src/pages/{Docs,DocForm,Items,Contacts,Payments,Banks,Accounting,Reports,Settings,SettingsExtra,Auth,Pos,Recurring,Inventory,TaxReports}.tsx`, `client/src/components/{ui,SendDoc,TaxPicker,Ecf,Layout}.tsx` (solo `aria-label`/`label`).
**Prohibido:** editar `client/src/styles.css` (es de Claude; pídele clases nuevas en tu informe), cambiar textos visibles, lógica o rutas.
**Evidencia:** [`evidencias/10-configuracion/movil__configuracion_tab_usuarios.png`](evidencias/10-configuracion/movil__configuracion_tab_usuarios.png) y el barrido (`noLabel` por ruta).
**Aceptación:** barrido con `sweep.js` reporta `noLabel = 0` y `hOverflow = 0` en `?tab=usuarios` a 375 px; sin cambios visuales a 1366 px (compara capturas).
**Pruebas obligatorias:** `npx tsc -b` limpio; `npm test` del servidor intacto; ejecuta el barrido con `playwright-cli` (ver `CHECKLIST_QA_ERP.md` §0 y §2) y adjunta los números antes/después.

---

## C-3 · Code splitting, logo y fuentes locales (COR-09, COR-10)

**Contexto:** `vite build` produce un único chunk de 986 kB (268 kB gzip). El logo `public/brand/logo.png` pesa 364 kB y se usa en `Layout.tsx` y `Auth.tsx` (existe `logo-devsdesign.png` de 72 kB). Inter, Saira y Manrope ahora se sirven desde `client/public/fonts`; el HTML de entrada no enlaza a Google Fonts.

**Objetivo:**
1. Carga diferida por ruta con `React.lazy`/`Suspense` en `App.tsx` (páginas pesadas: Settings, Reports, Accounting, Pos, Items, Docs/DocForm) y `build.rollupOptions.output.manualChunks` para `recharts`, `react`/`react-router`. Fallback: el componente `Loading` existente.
2. Reemplazar `/brand/logo.png` por una versión ligera (≤ 80 kB, usa `logo-devsdesign.png` o genera WebP) con `width`/`height` explícitos.
3. Verificar el origen y la licencia de las fuentes ya alojadas en `client/public/fonts/`; no añadir dependencias ni recursos de terceros externos.

**Archivos permitidos:** `client/src/App.tsx`, `client/vite.config.ts`, `client/index.html`, `client/src/components/Layout.tsx`, `client/src/pages/Auth.tsx`, `client/public/**`. Para el `@font-face` **no edites `styles.css`**: crea `client/src/fonts.css` e impórtalo desde `main.tsx`.
**Restricciones:** no cambiar rutas ni comportamiento; el servidor de producción (`npm start`) debe seguir sirviendo `client/dist`.
**Evidencia:** `vite build` actual: `index-*.js 986.36 kB │ gzip 268.45 kB`, aviso de chunks > 500 kB.
**Aceptación:** `npx vite build` sin aviso de chunk > 500 kB; chunk de entrada ≤ 400 kB; 0 peticiones a `fonts.googleapis.com`/`gstatic` (verifica con `playwright-cli requests`); logo ≤ 80 kB; navegación entre rutas sin errores de consola.
**Pruebas obligatorias:** `npx tsc -b`, `npx vite build` (pega la tabla de chunks), y un recorrido de 10 rutas con `playwright-cli` (consola sin errores).

---

## C-4 · Barrido Playwright como prueba de regresión (COR-12)

**Contexto:** la auditoría usó `docs/auditoria/sweep.js` (una función para `playwright-cli run-code`) que recorre 58 rutas y mide desbordes, errores de consola, respuestas ≥ 400, etiquetas y fuentes.

**Objetivo:** convertirlo en prueba repetible en `client/e2e/` (carpeta nueva) **sin dependencias nuevas**: un script Node (`client/e2e/sweep.mjs`) que invoque `playwright-cli` (instalado globalmente) o, si prefieres, documente el comando; con umbrales que hagan fallar la ejecución (código de salida ≠ 0) si hay: scroll horizontal > 0, errores de consola > 0, respuestas API ≥ 400 inesperadas, campos sin etiqueta > 0 (parámetro `--allow-noLabel` mientras COR-07 no esté hecho). Añadir `client/e2e/README.md` con el procedimiento (copia aislada, puertos 4200/5175, creación de datos demo por API).

**Archivos permitidos:** `client/e2e/**` (nuevos). **Prohibido:** tocar código de la app.
**Aceptación:** ejecutar el script sobre la copia aislada produce un resumen por ruta/resolución y falla (salida ≠ 0) si se introduce a propósito un `div` de 3000 px de ancho en una página de prueba.
**Pruebas obligatorias:** ejecución real mostrada en el informe (resumen y código de salida), en 375 y 1366 px.

---

## C-5 · Revisión independiente de un lote (plantilla)

**Contexto:** se te entregará un `git diff` (rama de Claude) de un lote de correcciones de interfaz.
**Objetivo:** revisar solo ese diff como ingeniero independiente: regresiones funcionales, accesibilidad, clases CSS usadas pero no definidas, estilos en línea nuevos, colores fuera de tokens, textos sin traducir, y violaciones de las reglas comunes de este documento.
**Archivos permitidos:** solo lectura (no edites).
**Salida:** lista de hallazgos con archivo:línea, severidad y propuesta; "sin hallazgos" si no hay. **Un solo pase por diff** (límite de uso).
