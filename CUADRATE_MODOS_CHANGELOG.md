# CUÁDRATE Modos — Registro de cambios

Base: `53a1e03` (etiqueta de restauración `PRE-CUADRATE-MODOS`). Rama: `fix/modos-codex`. Sin merge ni despliegue.

| Lote | Commit | Resumen |
|---|---|---|
| 1 | `52d3ab6` | `companies.ui_mode`/`ui_mode_pending`, `PUT /company/ui-mode` (admin), campos en `/auth/me` y `/company`, hook `useUiMode`, pruebas |
| 2 | `d34466e` (+ `8e00169`) | Pantalla `/elegir-modo`, redirección centralizada, tarjetas accesibles y responsive, capturas reales |
| 3 | `d3195c6` | Navegación declarativa Simple/Avanzado, menú "Nuevo" reducido, aviso de pantalla avanzada, reportes esenciales, guía no arranca en la selección |
| 4 | `8aaa641` | Tablero Simple con las fuentes existentes + gráfico de 7 días |
| 5 | `c213b9a`, `a7a3bbf`, `b476fa2` | Formularios Simple con "Más opciones" (documentos, productos, clientes, cobros/pagos), etiqueta de documento interno no fiscal, correcciones de QA |
| 6 | `677eaf3` | Cambio de modo desde Configuración y pie del menú, con confirmación |
| 7 | `1c7a790` | Pruebas de paridad fiscal, permisos, aislamiento e invariantes de datos |
| 8 | `5207cf9` | Contraste/foco/movimiento reducido, documentación técnica |

Cambios de servidor: 3 archivos de producción, 12 líneas (`db.js`, `routes/auth.js`, `routes/catalog.js`); el resto son pruebas. Cliente y documentos: ver `CUADRATE_MODOS_IMPLEMENTACION.md`. Totales `53a1e03..HEAD`: 28 archivos, +982/−162 líneas. Pruebas del servidor: 87 → 89.

No se modificó: lógica fiscal/contable, permisos, rutas de negocio, ni `Pos.tsx`.
Cada lote fue ejecutado por Codex (`codex-companion task --write`) y revisado, compilado, probado y commiteado por Claude.
