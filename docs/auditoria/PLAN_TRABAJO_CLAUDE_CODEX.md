# Plan de trabajo Claude + Codex

Origen: [`AUDITORIA_UI_UX_ERP.md`](AUDITORIA_UI_UX_ERP.md) · Detalle de tareas: [`BACKLOG_CORRECCIONES.md`](BACKLOG_CORRECCIONES.md) · Instrucciones para Codex: [`PROMPTS_CODEX.md`](PROMPTS_CODEX.md)

**Estado:** ninguna tarea ha sido ejecutada ni delegada. Este documento es el plan.

## 1. Disponibilidad y mecanismo real de Codex (verificado hoy)

- `codex` CLI 0.162.1 instalado en `/opt/homebrew/bin/codex`.
- Desde Claude Code se delega con la herramienta de subagentes usando el tipo `codex:codex-rescue` (ya usado con éxito en las fases POS y notas de débito/anticipos) o con la skill `codex:rescue`. Se puede ejecutar en segundo plano y devuelve un informe final.
- Límite de uso: el usuario pidió **no pasarse del límite del plan** → agrupar en encargos grandes, no repetir revisiones del mismo diff y detenerse si Codex avisa que el límite está cerca.
- Si Codex no estuviera disponible, los prompts de `PROMPTS_CODEX.md` son autocontenidos y pueden pegarse en una sesión manual de Codex.

## 2. Reparto de responsabilidades

| Claude (arquitecto y coordinador) | Codex (implementación y revisión independiente) |
|---|---|
| Decisiones de Design System y tokens; **dueño exclusivo de `styles.css`** y `ui.tsx` | Correcciones en páginas (`pages/*.tsx`), seeds, backend de seguridad |
| Priorización, ramas y orden de integración | Pruebas automáticas nuevas (`server/test/`, barrido Playwright) |
| Revisión de cada diff y de contratos de API | Revisión independiente del trabajo de Claude (un solo pase por lote) |
| Validación visual con `playwright-cli` y cierre de tareas | Refactor mecánico (etiquetas, lazy-loading, estilos en línea → clases ya definidas) |

**Regla de archivos:** un archivo = un propietario por lote. Codex **no edita `styles.css`**; si necesita una clase, la pide en su informe y Claude la añade. Así se evitan conflictos.

## 3. Metodología por lote (resumen de la Fase 11)

1. Elegir lote → 2. rama `fix/<lote>` desde la rama de trabajo (worktree aparte para Codex: `git worktree add ../Devs_ERP-codex-<lote> -b fix/<lote>-codex`) → 3. asignar tareas con archivos permitidos → 4. trabajo en paralelo sin archivos comunes → 5. Claude revisa cada diff (lectura completa, no solo el resumen del agente) → 6. integrar (`merge` de la rama de Codex a la de Claude) → 7. `npm test` + `tsc -b` + `vite build` → 8. barrido `playwright-cli` + capturas → 9. comparar antes/después con la carpeta `evidencias/` → 10. confirmar ausencia de regresiones con el checklist → 11. cerrar tareas **solo con evidencia** y registrar en el plan.

## 4. Lotes

### Lote 0 — Fundación visual (P1) · ~½ día
Primero, porque todo lo demás se verifica sobre pantallas bien dibujadas.
- **Claude:** COR-04 (clases faltantes), COR-05 (tipografía en controles). Archivo: `styles.css`.
- **Codex:** nada en este lote (evita tocar `styles.css`).
- **Salida:** capturas antes/después de las 7 pantallas con KPI y de Períodos.

### Lote 1 — Seguridad y datos (P1) · en paralelo con el Lote 0
- **Codex (backend, rama propia):** COR-01 (seed demo), COR-02 (límite de intentos), COR-03 (vencimiento de sesiones). Archivos: `server/src/db.js`, `server/src/routes/auth.js`, `server/src/index.js` (solo si hace falta), `server/test/*.test.js`.
- **Claude:** revisión del diff, decisión sobre vigencia/umbrales, y adaptar `client/src/lib/api.ts` si el 429 necesita mensaje propio.
- **Dependencias:** ninguna con el Lote 0 (carpetas distintas).

### Lote 2 — Accesibilidad y responsive (P2) · tras Lotes 0 y 1
- **Claude:** COR-08 (objetivos táctiles, solo `styles.css`) y componente `IconButton`/`Field` accesible en `ui.tsx`.
- **Codex:** COR-06 (`Settings.tsx`) y COR-07 (etiquetas, `autocomplete`, `<h1>` del POS en `pages/*.tsx`). Aviso: COR-07 toca muchos archivos → un solo encargo, sin que Claude edite esas páginas a la vez.
- **Dependencia:** COR-07 usa `Field`/`SearchInput` de `ui.tsx`; Claude entrega primero la versión accesible y luego Codex migra las páginas.

### Lote 3 — Rendimiento (P2)
- **Codex:** COR-09 (lazy por ruta, `App.tsx`, `vite.config.ts`) y COR-10 (logo y fuentes locales en `Layout.tsx`, `Auth.tsx`, `index.html`, `public/`).
- **Claude:** medición antes/después sobre el build de producción y revisión.
- **Dependencia:** COR-10 requiere decidir qué tipografías se alojan (Claude).

### Lote 4 — Listados y pruebas de regresión (P2)
- **Claude:** diseño de `DataTable` (componente nuevo, contrato de paginación) y decisión sobre `limit/offset` (toca contrato de listados → aprobación del usuario).
- **Codex:** COR-12 (script e2e del barrido) y luego migración de Facturas/Compras/Contactos/Items a `DataTable` (COR-11).
- **Dependencia:** COR-11 después de COR-12 (para detectar regresiones).

### Lote 5 — Pulido (P3)
- **Claude:** COR-13, COR-14, COR-15, COR-16.
- **Codex:** COR-17, COR-18, COR-19 (refactor mecánico por página, una página por encargo para revisar cómodo).

## 5. Tabla maestra

| ID | Tarea | Prioridad | Responsable | Dependencias | Archivos afectados | Criterio de aceptación | Estado |
|---|---|---|---|---|---|---|---|
| COR-01 | Seed demo con RNC/cédula válidos | P1 | Codex | — | `server/src/db.js`, `server/test/` | Factura B01 a cada cliente demo → 201 | **Verificada** |
| COR-02 | Límite de intentos de login | P1 | Codex | — | `server/src/routes/auth.js`, test | 6.º fallo → 429 | **Verificada** |
| COR-03 | Vencimiento de sesiones | P1 | Codex | — | `server/src/db.js`, `routes/auth.js`, test | Sesión vencida → 401 | **Verificada** |
| COR-04 | Clases KPI/badges/alert faltantes | P1 | Claude | — | `client/src/styles.css` | 7 pantallas con KPI correctos en 3 anchos | **Verificada** (commit `19df7c5`; capturas en `evidencias/lote0-despues/`) |
| COR-05 | Tipografía heredada en controles | P2 | Claude | COR-04 | `styles.css` | 0 rutas con Arial | **Verificada** (10 rutas medidas a 375 px: solo Inter, 0 desborde) |
| COR-06 | Usuarios responsive | P2 | Codex | COR-04 | `pages/Settings.tsx` | Sin desborde a 375 px | **Verificada** (`d9ab8fb`; `?tab=usuarios` sin desborde a 375 px) |
| COR-07 | Etiquetas accesibles / autocomplete / h1 POS | P2 | Codex | `Field` accesible (Claude) | 13 archivos de `pages/` y `ui.tsx` | `noLabel = 0` en barrido | **Verificada** (`d9ab8fb`, `8dcc6db`, `63efac6`; 0 campos sin etiqueta en 58 rutas × 375/1366 px) |
| COR-08 | Objetivos táctiles ≥ 44 px | P2 | Claude | COR-04 | `styles.css` | ≥ 95 % ≥ 44 px a 375 px | **Verificada** (`6b6a147`, `56fc965`; 23/223 bajo 44 px, todos enlaces de texto en tablas) |
| COR-09 | Code splitting por ruta | P2 | Codex | — | `App.tsx`, `vite.config.ts` | Chunk inicial ≤ 400 kB | **Verificada** (`3453c84`; chunk de entrada 208 kB, mayor chunk 385 kB, sin aviso > 500 kB) |
| COR-10 | Logo ligero y fuentes locales | P2 | Codex | Decisión de fuentes (Claude) | `Layout.tsx`, `Auth.tsx`, `index.html`, `public/` | 0 peticiones a Google Fonts | **Verificada** (logo 72 kB `3453c84`; fuentes Inter/Saira locales en `client/public/fonts`, 0 peticiones externas) |
| COR-11 | Paginación y orden (`DataTable`) | P2 | Claude (diseño) + Codex | COR-12, aprobación de contrato | `ui.tsx`, `Docs.tsx`, `Contacts.tsx`, `Items.tsx`, rutas de listado | 1 000 filas < 200 ms | **Verificada** (documentos, contactos, pagos y productos; resumen en servidor, estado en la URL; 28/28 pruebas; barrido 60/60 a 375 y 1366 px) |
| COR-12 | Barrido Playwright como prueba | P2 | Codex | — | `client/e2e/` (nuevo) | Falla ante desbordes/errores | **Verificada** (`b9c78ea`; `client/e2e/sweep.mjs` y `README.md`) |
| COR-13 | 404 con CTA | P3 | Claude | — | `App.tsx` | CTA funcional | **Verificada** (`6068a97`; vista 404 institucional con CTA funcional) |
| COR-14 | Gráfico del tablero | P3 | Claude | COR-04 | `Dashboard.tsx` | Sin etiquetas solapadas | **Verificada** (`minTickGap={24}`, `preserveStartEnd`, `tickFormatter` `k`) |
| COR-15 | Layout ≥ 2560 px | P3 | Claude | Decisión de diseño | `styles.css` | Captura aprobada | **Verificada** (`.content` centrado con `max-width: 1480px`, sin deformación a 4K) |
| COR-16 | Flags de React Router | P3 | Claude | — | `main.tsx` | 0 avisos de consola | **Verificada** (`6068a97`; future flags v7 activadas en `main.tsx`) |
| COR-17 | Reducir estilos en línea | P3 | Codex | COR-04, COR-05 | páginas, una por encargo | −60 % sin cambio visual | Pendiente |
| COR-18 | Hex sueltos → tokens | P3 | Codex | COR-17 | `pages/*.tsx` | 0 hex en TSX | Pendiente |
| COR-19 | Peticiones duplicadas | P3 | Codex | — | `Dashboard.tsx`, listados | Informe + eliminación | Pendiente |

## 6. Registro de ejecución

- **14/10/2026 — Lote 0:** el commit `19df7c5` (rama `redisenio-integral`) ya contenía COR-04 y COR-05 (otro agente/persona lo hizo en paralelo). No se repitió: se **verificó** con `playwright-cli` — KPI en 4 columnas (laptop) y 1 (375 px), badges de períodos con color, solo fuente Inter en 10 rutas, 0 scroll horizontal. Ese commit también incluyó este informe y las capturas.
- **14/10/2026 — Lote 1:** delegado a Codex (prompt C-1) en el worktree `Devs_ERP-codex-lote1`, rama `fix/lote1-codex`. Codex y otro agente produjeron versiones casi idénticas; se conservó la ya presente en `redisenio-integral` (`c480692`, formato de fecha único) más la migración/limpieza de sesiones viejas del Lote de Codex. 10/10 pruebas; migración comprobada con sesión sin fecha, vencida y vigente. Worktree y rama de Codex eliminados.

- **14/10/2026 — Lotes 2 y 3:** varios agentes trabajaron en paralelo en `redisenio-integral`. Verificado por Claude con `playwright-cli`: etiquetas 90→0 (laptop) y 27→0 (móvil), 0 errores de consola, 0 respuestas ≥ 400, 0 scroll horizontal. COR-07 restante (líneas de documentos, buscador global, reportes) lo hizo Codex en un worktree interno `.worktrees/` (el primer intento falló por escribir fuera de su carpeta de trabajo); el CSS de COR-08 lo completó Claude.

## 7. Riesgos y mitigaciones

- **Conflictos entre agentes** → un propietario por archivo y worktrees separados; `styles.css` solo de Claude.
- **Otros agentes ya trabajan en `redisenio-integral`** (hay commits nuevos cada pocas horas): antes de cada lote, `git status` y `git log` para confirmar que la rama no se movió; no pisar cambios ajenos.
- **Regresiones visuales silenciosas** → capturas antes/después y barrido automatizado en cada lote.
- **COR-11 cambia contrato de listados** → requiere aprobación previa del usuario.
- **Límite de uso de Codex** → lotes 1, 2 y 3 son los de mayor valor por encargo; el Lote 5 puede postergarse.
