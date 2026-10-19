# Auditoría del Design System — Devs_ERP

Base: `client/src/styles.css` (2 123 líneas, un solo archivo) y componentes en `client/src/components/` y `client/src/pages/`.

## 1. Estado actual

- **Tokens** en `:root`: `--brand #002D5D`, `--accent #58CACA`, `--accent-600 #187A7A`, `--ink`, `--muted`, `--line`, `--bg`, `--green/--red/--amber/--blue` (+ `-bg`), `--radius`, `--shadow`. Línea gráfica DevsDesign clara y coherente.
- **Tipografía:** Inter, Saira y Manrope se sirven desde archivos locales en `client/public/fonts`. La procedencia/licencia debe confirmarse antes de distribuirlos.
- **Componentes base** (`ui.tsx`): `ToastProvider`, `useFetch`, `PageHeader`, `Empty`, `StatusBadge`, `Loading`, `ErrorBox`, `Modal` (con trampa de foco y Escape), `Field`, `SearchInput`, `Combo`, `useConfirm`.
- **Clases:** `.btn` (+ `primary/ghost/danger/sm/icon`), `.card`, `.grid g2/g3/g4`, `.table`, `.modal`, `.badge` (+ `green/red/amber/blue/gray`), `.alert` (+ `error/warn/info`), `.seg`, `.tabs`, `.kpi`, `.switch`, `.check`.
- Varios rediseños sucesivos (ramas `ui-pulido`, `redisenio-integral`) añadieron secciones nuevas al final del mismo archivo.

## 2. Inconsistencias medidas

| # | Hallazgo | Medición | Impacto |
|---|---|---|---|
| D-1 | **Clases usadas y no definidas** (JSX ↔ CSS desincronizados) | `doc-kpis-bar`, `doc-kpi-label`, `doc-kpi-value` (7 páginas); `badge success/danger/warning/info` (Períodos, Contactos, Items, Tablero); `alert warning` (Settings) vs `.alert.warn` definida; `font-semibold`, `justify-between` (utilidades estilo Tailwind inexistentes) | Pantallas visiblemente rotas (UI-001/002) |
| D-2 | **Dos vocabularios de variantes** | Badges: `green/red/amber/blue/gray` en CSS vs `success/danger/warning/info` en JSX. Alertas: `.warn` vs `warning` | Cada rediseño inventó nombres nuevos |
| D-3 | **Nombres KPI duplicados** | `.kpi` (clásico), `.doc-kpi-card`/`.doc-kpi-val`/`.doc-kpi-sub` (CSS) y `.doc-kpi-label`/`.doc-kpi-value`/`.doc-kpis-bar` (JSX) | Tres implementaciones de la misma tarjeta |
| D-4 | **Estilos en línea masivos** | 602 `style={{…}}` en 19 archivos; los mayores: Items 85, Banks 67, Docs 52, Contacts 47, Accounting 40, Settings 39 | Imposible re-tematizar; deriva visual |
| D-5 | **Colores sueltos** | 221 hex en TSX frente a 75 hex distintos en CSS; hay valores fuera de la paleta (p. ej. fondos `#dcfce7`, `#ffedd5` en `.pill.*`) | Rompe la línea gráfica |
| D-6 | **Controles sin heredar tipografía** | Arial detectado en `input/select/button` de 8 rutas | Mezcla de fuentes (UI-003) |
| D-7 | **Alturas/targets no unificados** | `.btn.sm` e `.input.sm` = 32 px (`styles.css:716`, `:769`); < 44 px en móvil en 40–70 % de los controles medidos | Táctil deficiente (UI-009) |
| D-8 | **Etiquetas de campo** | `Field` ofrece `<label>` pero muchos inputs se escriben a mano sin él | Accesibilidad (UI-010) |
| D-9 | **Un solo archivo CSS** de 2 123 líneas con secciones superpuestas ("Punto de venta", "rediseño", "Apex Studio") | Reglas que se pisan; difícil de mantener | Riesgo de regresión |
| D-10 | **Tablas** | Cada pantalla repite `<div className="table-wrap"><table className="table">` con ajustes propios; sin componente `DataTable` (orden, paginación, vacío, carga) | FN-004 |

## 3. Qué debe unificarse (decisiones de arquitectura)

1. **Una sola escala de variantes semánticas:** `success | warning | danger | info | neutral` para `badge`, `alert`, `kpi`, `toast`. Mantener `green/red/amber/blue/gray` como alias durante la migración y retirarlos después.
2. **Un solo componente `KpiCard`** (`<KpiCard label value sub tone />`) y un contenedor `.kpi-grid`; eliminar los tres nombres actuales.
3. **Reset de formularios:** `button, input, select, textarea { font: inherit; color: inherit; }` en la capa base.
4. **Escala de espaciado** (`--space-1…8`) y de alturas de control (`--control-h: 40px`; `--control-h-touch: 44px` bajo 768 px). Sustituir `style={{ marginBottom: 16 }}` por clases utilitarias mínimas (`.stack`, `.row`, `.mb-4`).
5. **Tokens de color completos:** añadir `--success/--warning/--danger/--info` con `-bg` y `-ink` (contraste AA) y prohibir hex en TSX.
6. **Componentes compartidos que faltan:** `DataTable` (cabecera, vacío, carga, paginación, orden), `StatusBadge` único (ya existe, falta que todos lo usen), `ActionMenu` (el menú "Más acciones" de `DocView`), `FormSection`, `IconButton` (con `aria-label` obligatorio).
7. **Partir `styles.css`** en capas: `base.css` (reset + tokens), `components.css`, `layout.css`, `pages/*.css` (POS, documentos), importadas en orden.

## 4. Componentes a refactorizar (prioridad)

| Componente / archivo | Motivo |
|---|---|
| `pages/Docs.tsx` (KPI + tabla) | Usa clases inexistentes; candidata a `KpiCard` + `DataTable` |
| `pages/Accounting.tsx` (Períodos) | `badge success/danger`, KPI sin estilo, 40 estilos en línea |
| `pages/Items.tsx` (826 líneas, 85 estilos) | Mayor deuda; dividir en lista / formulario / ajustes |
| `pages/Settings.tsx` (594 líneas) | Pestañas en un solo archivo; tabla de usuarios no responsive |
| `pages/Banks.tsx`, `Contacts.tsx`, `Payments.tsx`, `Reports.tsx` | KPI y estilos en línea |
| `pages/Pos.tsx` (904 líneas) | Dividir en `OpenShift`, `Register`, `PayModal`, `CloseModal` |
| `components/ui.tsx` | Añadir `KpiCard`, `DataTable`, `IconButton`; `Field` accesible por defecto |

## 5. Recomendaciones visuales

- Mantener fondos blancos/gris muy claro y la paleta marino + turquesa; nunca texto blanco sobre `#58CACA`.
- Dar a las tarjetas KPI una jerarquía única: etiqueta (12 px, `--muted`) → valor (22–24 px, `--ink`, `tabular-nums`) → subtexto (12 px) con borde izquierdo de 3 px por tono.
- Tablero: usar barras (no área suavizada) cuando haya pocos días con datos; mostrar etiquetas cada N días.
- Pantallas ≥ 2560 px: ampliar `max-width` del contenido a ~1 800 px o permitir "ancho completo" en tablas.
- Estado vacío con acción primaria en todas las listas; 404 con botón "Ir al inicio".
