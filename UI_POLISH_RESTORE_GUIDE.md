# Guía de Gestión y Restauración: UI Polish Premium ERP

Esta guía proporciona instrucciones paso a paso para conservar, comparar o restaurar el diseño visual de Devs_ERP según las necesidades del equipo o del usuario.

---

## 1. Cómo Conservar el Nuevo Diseño

Las mejoras visuales se encuentran actualmente en la rama independiente `ui-premium-refinement`. Para consolidarlas e integrarlas en tu flujo principal de desarrollo cuando estés completamente satisfecho:

```bash
# 1. Asegurar que estás en la rama con las mejoras
git checkout ui-premium-refinement

# 2. Si deseas integrarla en tu rama principal de trabajo (ej. redisenio-integral):
git checkout redisenio-integral
git merge --no-ff ui-premium-refinement -m "merge: integracion de refinamiento visual premium SaaS"
```

---

## 2. Cómo Volver a la Versión Visual Anterior (Deshacer Todo)

Si en cualquier momento deseas regresar al 100% al diseño visual original previo al refinamiento:

```bash
# 1. Cambiar a la rama original
git checkout redisenio-integral

# 2. Restaurar al tag baseline exacto
git reset --hard ERP-UI-BASELINE-PREMIUM
```

> **Garantía de Seguridad:** La base de datos SQLite (`server/devs_erp.db`), los archivos `.env` y las rutas del backend **no** se ven afectados de ninguna forma por esta restauración.

---

## 3. Cómo Descartar Únicamente un Lote Específico

Cada mejora visual fue registrada en un commit atómico e independiente:

- **LOTE 1** (`7a6908c`): Tokens de elevación, sombras multicapa y curvas de movimiento.
- **LOTE 2** (`627cdf4`): Botones táctiles, estado loading embebido e inputs con focus ring cyan.
- **LOTE 3** (`66a2f03`): Modales con blur de 8px, rotación de botón de cierre y dropdowns con origen direccional.
- **LOTE 4** (`68b071e`): Skeleton loaders, shimmer progresivo y filas de carga en tablas.
- **LOTE 5** (`9751bba`): Transición suave `pageEntrance` en navegación.
- **LOTE 6** (`89b89ce`): Hover en filas de tablas y microinteracción de ordenamiento.
- **LOTE 7** (`c127cf1`): Ajustes responsive y scroll táctil en tablas.

Para revertir únicamente un lote (por ejemplo, el Lote 5 de transiciones de navegación):

```bash
# Revertir un lote sin tocar los demás
git revert 9751bba --no-edit
```

---

## 4. Cómo Comparar las Dos Versiones

### Opción A: Comparativa Visual con Capturas E2E
Las capturas automáticas de alta resolución se encuentran organizadas en:
- **Antes (Baseline):** `client/e2e/screenshots/baseline/`
- **Después (Refinado):** `client/e2e/screenshots/after/`

Puedes abrir cualquier par de imágenes lado a lado para verificar el impacto visual:
- `client/e2e/screenshots/baseline/02_dashboard.png` vs. `client/e2e/screenshots/after/02_dashboard.png`
- `client/e2e/screenshots/baseline/10_header_nuevo_dropdown.png` vs. `client/e2e/screenshots/after/10_header_nuevo_dropdown.png`
- `client/e2e/screenshots/baseline/11_modal_empresa.png` vs. `client/e2e/screenshots/after/11_modal_empresa.png`

### Opción B: Comparativa de Código en Git
Para ver exactamente qué líneas cambiaron respecto al estado original:

```bash
# Resumen de archivos modificados
git diff ERP-UI-BASELINE-PREMIUM --stat

# Diferencia detallada de estilos
git diff ERP-UI-BASELINE-PREMIUM client/src/styles.css
```

### Opción C: Alternar en Vivo entre Ramas
Puedes alternar instantáneamente entre la versión original y la refinada sin reiniciar servidores:

```bash
# Ver versión original en vivo:
git checkout redisenio-integral

# Regresar a la versión refinada en vivo:
git checkout ui-premium-refinement
```
*Vite reflejará el cambio en caliente (HMR) en el navegador en menos de 100ms.*

---

## 5. Recuperación del Proyecto sin Pérdida de Datos

En caso de cualquier eventualidad o conflicto con ramas de otros desarrolladores:

```bash
# 1. Poner a salvo cualquier cambio local no commiteado
git stash push -u -m "backup-local"

# 2. Volver al estado limpio del baseline verificado
git checkout ERP-UI-BASELINE-PREMIUM

# 3. La base de datos SQLite y las credenciales permanecen 100% intactas
```
