# Protocolo de Restauración: ERP-UI-BASELINE-PREMIUM

Este documento certifica y detalla el punto de restauración exacto creado antes de iniciar el refinamiento visual premium de Devs_ERP, garantizando la reversibilidad al 100% de cualquier cambio visual sin pérdida de datos ni afectación a la lógica de negocio.

---

## 1. Datos Generales del Baseline

- **Identificador del Baseline:** `ERP-UI-BASELINE-PREMIUM`
- **Tipo de Referencia Git:** Git Annotated Tag (`ERP-UI-BASELINE-PREMIUM`)
- **Rama Original de Partida:** `redisenio-integral`
- **Rama de Trabajo de Refinamiento:** `ui-premium-refinement`
- **Commit SHA Exacto:** `25b2fcc62ceaa4194fad2e1b1cb58e7076ebc104`
- **Mensaje del Commit:** `build: add @playwright/cli as devDependency`
- **Fecha y Hora de Creación:** 2026-10-14 21:07:32 -04:00
- **Estado Original del Repositorio:** Limpio (`working tree clean`), sin cambios pendientes ni sin guardar.
- **Entorno del Servidor API:** Node.js Express / SQLite (`server/`), suite de pruebas 19/19 pasando.
- **Entorno Frontend:** React 18 + Vite + Tailwind/CSS Modules (`client/`), build limpio en ~2.1s.

---

## 2. Elementos Respaldados y Protegidos

1. **Tokens y Estilos Base:**
   - `client/src/styles.css` (variables CSS `--font-*`, `--color-*`, `--radius-*`, utilidades).
   - `client/tailwind.config.js` y `client/postcss.config.js`.
2. **Componentes Compartidos de Interfaz:**
   - Layout global: `client/src/components/Layout.tsx`.
   - Navegación, Header y Sidebar: incluidos en `Layout.tsx`.
   - Componentes UI modulares: `client/src/components/ui/` (botones, modales, cards, inputs, dropdowns).
3. **Módulos y Pantallas Principales:**
   - `Dashboard.tsx`
   - `Invoices.tsx` (Facturación y NCF)
   - `Contacts.tsx` (Clientes y Proveedores)
   - `Inventory.tsx` (Ítems, listas y almacenes)
   - `Banking.tsx` (Cuentas y transferencias)
   - `Reports.tsx` (Centro de reportes y analítica DGII)
   - `Accounting.tsx` (Contabilidad y Activos Fijos)
   - `Settings.tsx` (Configuraciones de empresa)
4. **Base de Datos y Lógica:**
   - Base de datos SQLite (`server/database/` y `/tmp/devs-ui.db`).
   - Rutas y controladores de Express (`server/src/`).
   - Totalmente desacoplados e intangibles por el proceso de refinamiento visual.

---

## 3. Procedimiento de Verificación de Integridad

Para verificar en cualquier momento que el tag y el commit de referencia están intactos:

```bash
# Verificar commit del tag
git rev-parse ERP-UI-BASELINE-PREMIUM
# Debe retornar exactamente: 25b2fcc26b010be5ebda0683a6b5a3ebcf0ef899

# Ver el estado comparativo contra el baseline
git diff ERP-UI-BASELINE-PREMIUM --stat
```

---

## 4. Procedimientos de Restauración

### Opción A: Restauración Inmediata y Completa (Regreso a la versión original)
Si se desea descartar totalmente las mejoras visuales y volver a la versión original:

```bash
# 1. Asegurar no tener archivos a medio editar
git stash

# 2. Regresar a la rama original
git checkout redisenio-integral

# 3. Restablecer el estado exacto del baseline
git reset --hard ERP-UI-BASELINE-PREMIUM

# 4. Reinstalar o verificar dependencias de ser necesario
npm install --prefix client
```

*Nota:* Esto no toca la base de datos ni los archivos ignorados de configuración.

### Opción B: Conservar la Rama de Trabajo sin Descartarla y Regresar a la Original
Si se desea pausar el refinamiento o mostrar a otros la versión original sin borrar el progreso:

```bash
# 1. Guardar commits en la rama de mejoras
git add .
git commit -m "wip: refinamiento visual en progreso"

# 2. Cambiar a la rama original del baseline
git checkout redisenio-integral

# Para volver a las mejoras en cualquier momento:
git checkout ui-premium-refinement
```

### Opción C: Revertir Selectivamente un Lote Específico
Cada lote de refinamiento visual se registrará en un commit independiente claramente identificado (`lote-1: tokens`, `lote-2: buttons`, etc.).
Para revertir únicamente un lote sin afectar los demás:

```bash
# Revertir un commit específico manteniendo los demás lotes
git revert <HASH_DEL_LOTE> --no-edit
```

---

## 5. Garantía de Seguridad de Datos
- Las bases de datos SQLite y los entornos de servidor **NO** son modificados por los comandos Git de restauración.
- No se han almacenado credenciales ni secretos en este baseline.
- La restauración solo impacta el código de presentación del cliente frontend.
