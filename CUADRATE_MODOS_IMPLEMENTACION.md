# Implementación de modos SIMPLE / AVANZADO

Inventario contrastado con `git log --reverse 53a1e03..HEAD` y `git diff 53a1e03..HEAD --name-status`. Los archivos listados son exactamente los añadidos o modificados por los lotes 1–7; Lote 8 añade los dos documentos y el pulido CSS indicados al final.

## Archivos por lote

### Lote 1 — Persistencia y contexto

- `server/src/db.js` — columnas aditivas de preferencia y selección pendiente.
- `server/src/routes/auth.js` — incluye modo en sesión y registra empresas nuevas con elección pendiente.
- `server/src/routes/catalog.js` — lectura y actualización de modo por empresa, con autorización de administrador.
- `server/test/ui-mode.test.js` — pruebas de persistencia y rutas.
- `client/src/lib/auth.tsx` — tipa los datos de modo de empresa.
- `client/src/lib/mode.ts` — hook del modo y actualización de preferencia.

### Captura visual (commit entre lotes 1 y 2)

- `client/public/brand/modos/advanced.png` — captura de referencia del modo avanzado.
- `client/public/brand/modos/simple.png` — captura de referencia del modo Simple.

### Lote 2 — Selección inicial

- `client/src/App.tsx` — carga la selección y aplica redirección inicial.
- `client/src/pages/ModeSelect.tsx` — opciones visuales y confirmación de modo.
- `client/src/styles.css` — estilos de la pantalla de selección.
- `client/public/brand/modos/simple.png` — actualiza la captura del modo Simple.

### Lote 3 — Navegación y orientación

- `client/src/components/Layout.tsx` — navegación según modo y aviso de pantalla avanzada.
- `client/src/lib/navigation.tsx` — menús declarativos Simple y Avanzado.
- `client/src/pages/Reports.tsx` — selección/presentación de reportes esenciales.
- `client/src/styles.css` — estilos de navegación y aviso.
- `client/src/tours/TourProvider.tsx` — evita iniciar la guía durante la selección y adapta el desplazamiento.

### Lote 4 — Tablero Simple

- `client/src/App.tsx` — elige el tablero de inicio según el modo.
- `client/src/pages/Reports.tsx` — reutiliza fuentes de reportes para la presentación Simple.
- `client/src/pages/SimpleDashboard.tsx` — resumen, acciones y actividad del negocio.
- `client/src/pages/SimpleSalesChart.tsx` — gráfico semanal del tablero.
- `client/src/styles.css` — estilos del tablero Simple.

### Lote 5a — Formularios (parcial)

- `client/src/components/MoreOptions.tsx` — panel plegable de campos secundarios.
- `client/src/pages/Contacts.tsx` — simplifica y agrupa campos.
- `client/src/pages/DocForm.tsx` — simplifica el formulario de documentos.
- `client/src/pages/Docs.tsx` — ajustes de presentación de documentos.
- `client/src/pages/Items.tsx` — simplifica y agrupa campos de productos.
- `client/src/pages/Payments.tsx` — simplifica campos de pagos.
- `client/src/styles.css` — estilos de formularios simplificados.

### Lote 5b — Formularios completos

- `client/src/components/MoreOptions.tsx` — conserva sincronía con la apertura por defecto.
- `client/src/pages/DocForm.tsx` — completa campos secundarios en “Más opciones”.
- `client/src/pages/Items.tsx` — completa campos secundarios de productos.
- `client/src/pages/Payments.tsx` — completa campos secundarios de pagos.

### Lote 5c — Factura Simple

- `client/public/brand/modos/simple.png` — actualiza captura con la factura Simple.
- `client/src/pages/DocForm.tsx` — paneles consolidados y vista previa de Simple.
- `client/src/styles.css` — estilos de paneles de factura.

### Lote 6 — Cambio de modo

- `client/src/components/Layout.tsx` — enlace de cambio en el pie del menú.
- `client/src/components/ModeSwitcher.tsx` — cambio desde Configuración.
- `client/src/pages/Settings.tsx` — incorpora el selector a Configuración.
- `client/src/styles.css` — estilos del selector y del enlace.

### Lote 7 — Garantías

- `server/test/ui-mode-guards.test.js` — garantías de permisos, invariantes fiscales y aislamiento del modo.

### Lote 8 — Pulido y documentación

- `client/src/styles.css` — enlaces de modo legibles, foco visible y movimiento reducido.
- `CUADRATE_MODOS_ARQUITECTURA.md` — modelo, API, flujo y comportamiento implementado.
- `CUADRATE_MODOS_IMPLEMENTACION.md` — historial técnico y guía de extensión.

## Decisiones y compromisos técnicos

- El modo se guarda en `companies` y se consulta en el contexto de empresa. Las filas existentes conservan el valor predeterminado Avanzado y no quedan pendientes.
- La selección inicial solo está pendiente para empresas creadas por el endpoint de registro.
- Simple cambia la navegación y algunas presentaciones. Las rutas avanzadas permanecen disponibles por URL y las validaciones de permisos existentes siguen vigentes.
- “Más opciones” oculta controles secundarios sin desmontarlos; su estado de formulario se conserva.
- El tablero reutiliza endpoints existentes de reportes y aplica las capacidades existentes a las acciones.
- Cambiar el modo conserva los datos. El servidor exige administrador y filtra por la empresa de la petición.
- El modo no determina régimen fiscal ni cambia procesos contables o fiscales.

## Cómo extender

### Añadir una pantalla al menú Simple

Añade un `NavItem` a `SIMPLE_NAV` en `client/src/lib/navigation.tsx`, con la ruta ya existente. Mantén el control de acceso en el mecanismo de permisos existente. No hay que condicionar rutas del servidor por modo.

### Mover un campo a “Más opciones”

En el formulario correspondiente, coloca el control existente como hijo de `MoreOptions` en `client/src/components/MoreOptions.tsx`; conserva el mismo estado, validación y nombre enviado. Comprueba los casos de apertura automática que usa el formulario antes de cambiar el valor por defecto.

### Añadir un tercer modo

El modelo y la interfaz actuales son deliberadamente binarios (`simple | advanced`). Un tercer modo requiere ampliar la validación de `PUT /company/ui-mode`, el tipo `UiMode`, las opciones del selector, la navegación, la selección inicial y las decisiones de presentación. También habría que revisar pruebas y esta documentación. No se debe asociar el modo nuevo con permisos, régimen fiscal o rutas bloqueadas.
