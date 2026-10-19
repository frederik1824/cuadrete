# Backlog de correcciones — Devs_ERP

IDs `COR-xx`. Hallazgos de origen en [`AUDITORIA_UI_UX_ERP.md`](AUDITORIA_UI_UX_ERP.md). Ninguna tarea está implementada (estado: Pendiente).

Reglas generales para todas: no cambiar contratos de API ni cálculos; no tocar `server/devs_erp.db`; probar en copia aislada; `cd server && npm test` y `cd client && npx tsc -b` deben pasar; verificación visual con `playwright-cli` según [`CHECKLIST_QA_ERP.md`](CHECKLIST_QA_ERP.md).

---

## P1 — Alta

### COR-01 · Seed demo con identificaciones válidas — origen FN-003
- **Qué:** en `server/src/db.js` (`seedDemo`) reemplazar los datos de identificación por marcadores de demostración que no correspondan a personas o empresas reales; no usar identificaciones válidas de terceros.
- **Aceptación:** registrar empresa con `demo:true` y crear factura B01 a cada cliente demo → 201. Prueba automatizada que recorre los contactos del seed y valida su identificación.
- **Nota aparte (no es código):** la base **real** tiene 5 de 6 contactos con identificación inválida; el contador debe corregirlos antes de facturar B01/E31 a esos clientes.

### COR-02 · Límite de intentos de login — origen FN-001
- **Qué:** bloqueo temporal por correo+IP (p. ej. 5 fallos en 10 min → 429 con mensaje en español y `Retry-After`). Tabla o mapa en memoria con limpieza; no nuevas dependencias.
- **Aceptación:** 6.º intento fallido devuelve 429; un login correcto antes del límite reinicia el contador; prueba en `server/test/`.

### COR-03 · Vencimiento de sesiones — origen FN-002
- **Qué:** columna `sessions.expires_at` (migración con `addColumn`), vigencia 12 h con renovación deslizante, `requireAuth` rechaza vencidas (401 → el cliente ya redirige a `/login`). Limpieza de sesiones vencidas al arrancar.
- **Aceptación:** sesión con `expires_at` pasado → 401; sesiones existentes sin valor se migran con +12 h; prueba automatizada.

### COR-04 · Clases del Design System faltantes — origen UI-001, UI-002
- **Qué:** definir en `styles.css` `.doc-kpis-bar` (grid responsive 4/2/1 columnas), `.doc-kpi-card` + `.doc-kpi-label` + `.doc-kpi-value` + `.doc-kpi-sub`, y `.badge.success/.danger/.warning/.info` (alias de `green/red/amber/blue` con los tokens), y `.alert.warning` (alias de `.warn`). Eliminar duplicados `.doc-kpi-val`.
- **Aceptación:** en `/ingresos/facturas`, `/gastos/facturas`, `/contactos`, `/inventario/items`, `/bancos`, `/contabilidad/periodos`, `/reportes/valor-inventario` las tarjetas se ven en fila (≥ 1024 px), 2 columnas (768 px) y 1 (375 px), con padding y valor destacado; el badge "Abierto/Cerrado" de períodos tiene color. Captura antes/después.

---

## P2 — Media

### COR-05 · Tipografía en controles — origen UI-003
- `button, input, select, textarea { font: inherit; }` en la capa base. **Aceptación:** barrido de fuentes en las 8 rutas ya no reporta Arial.

### COR-06 · Tabla de usuarios responsive — origen UI-004
- En `Settings.tsx` (`UsersTab`): envolver en `.table-wrap` con scroll interno o convertir a tarjetas bajo 640 px. **Aceptación:** a 375 px `scrollWidth ≤ innerWidth` en `?tab=usuarios`.

### COR-07 · Etiquetas accesibles en campos — origen UI-010, UI-012, FN-005
- Todo `input/select/textarea` visible con `<label>`, `aria-label` o `aria-labelledby`; filtros de fecha y búsqueda de listados incluidos; `autocomplete` en login/registro (`current-password`, `new-password`, `email`); `<h1>` visible o `sr-only` en `/pos`. Archivos: `Docs.tsx`, `DocForm.tsx`, `Items.tsx`, `Contacts.tsx`, `Payments.tsx`, `Banks.tsx`, `Accounting.tsx`, `Reports.tsx`, `Settings.tsx`, `SettingsExtra.tsx`, `Auth.tsx`, `Pos.tsx`, `ui.tsx` (`SearchInput`).
- **Aceptación:** el barrido reporta `noLabel = 0` en todas las rutas (excepción: checkboxes dentro de `<label>`).

### COR-08 · Objetivos táctiles — origen UI-009, UI-011
- Bajo 768 px: `.btn`, `.btn.sm`, `.btn.icon`, `.input`, enlaces de menú y pestañas con alto mínimo 44 px (sin cambiar escritorio). Iconos sueltos < 24 px (tablero, libro diario) con área de clic ≥ 32 px.
- **Aceptación:** a 375 px, ≥ 95 % de los botones/enlaces visibles miden ≥ 44 px de alto; sin desbordes nuevos.

### COR-09 · División del bundle — origen UI-013
- `React.lazy` + `Suspense` por ruta en `App.tsx` (Settings, Reports, Accounting, Pos, Items…) y `manualChunks` para `recharts`. **Aceptación:** `vite build` sin aviso de chunk > 500 kB; chunk inicial ≤ 400 kB (≈ 120 kB gzip); navegación sin errores y con `Loading` visible.

### COR-10 · Recursos de marca y fuentes — origen UI-014, UI-015
- Usar `logo-devsdesign.png` (o WebP) en `Layout.tsx`/`Auth.tsx` con `width/height`; mantener las fuentes alojadas localmente en `public/fonts` y confirmar sus licencias antes de publicar. **Aceptación:** 0 peticiones a `fonts.googleapis.com`; logo ≤ 80 kB; sin salto de diseño.

### COR-11 · Paginación y orden en listados — origen FN-004
- Componente `DataTable` con paginación de 50 filas y orden por columna en Facturas, Compras, Contactos, Items; parámetros opcionales `limit/offset` en listados (compatibles hacia atrás). **Aceptación:** con 1 000 documentos de prueba la lista renderiza < 200 ms y navega por páginas. *(Toca contrato de listados: requiere decisión del arquitecto.)*

### COR-12 · Pruebas de regresión visual — soporte
- Script Playwright reutilizable con el barrido de esta auditoría (`docs/auditoria/sweep.js` → `client/e2e/`), con umbrales (0 desbordes, 0 errores de consola). **Aceptación:** corre con un comando y falla ante regresiones.

---

## P3 — Baja

| ID | Tarea | Origen | Aceptación |
|---|---|---|---|
| COR-13 | 404 con botón "Ir al inicio" y búsqueda | UI-007 | `/ruta-inexistente` muestra CTA funcional |
| COR-14 | Gráfico del tablero: barras si ≤ 7 días con datos; etiquetas del eje X cada N días | UI-005 | Sin etiquetas solapadas a 375 px |
| COR-15 | Layout ≥ 2560 px: `max-width` 1 800 px o modo ancho en tablas | UI-006 | Decisión de diseño aprobada y captura |
| COR-16 | React Router `future` flags (`v7_startTransition`, `v7_relativeSplatPath`) | consola | 0 avisos de consola |
| COR-17 | Reducir `style={{}}` (602) por páginas: sustituir por clases | UI-008 | Meta: −60 % en Items/Banks/Docs/Contacts sin cambio visual (comparación de capturas) |
| COR-18 | Mover hex sueltos de TSX a tokens | UI-008 | 0 hex en `*.tsx` salvo colores de gráficos |
| COR-19 | Verificar peticiones duplicadas del tablero/listados | UI-016 | Informe de `requests`; eliminar duplicadas |
