# Checklist UX de CUÁDRATE

Aplicar a cada módulo y ambos modos. Las filas quedan **pendientes de verificación en navegador** en esta auditoría, salvo la evidencia estática indicada.

## Tarea y contenido

- [ ] La acción primaria coincide con la intención común del usuario.
- [ ] El encabezado nombra la tarea y el subtítulo explica el resultado.
- [ ] La pantalla diferencia importe facturado, cobrado, pendiente, gasto y estimación.
- [ ] El lenguaje técnico está explicado en contexto; el nombre legal se conserva.
- [ ] Los campos no esenciales se revelan sin desaparecer permanentemente.
- [ ] Los errores explican qué corregir y conservan la entrada del usuario.
- [ ] Loading, error, vacío y éxito tienen estado visible y accesible.

## Navegación y controles

- [ ] Se identifica el módulo activo y es fácil volver al inicio.
- [ ] Simple reduce opciones iniciales sin quitar capacidades contratadas.
- [ ] Avanzado conserva todos los módulos, rutas y acciones existentes.
- [ ] La interfaz no eleva permisos ni usa ocultamiento como control de seguridad.
- [ ] Tab, Shift+Tab, Enter/Espacio, Escape y foco visible funcionan en modales/menús.
- [ ] Responsive no genera scroll accidental ni controles ilegibles.

## Fiscalidad y permisos

- [ ] Modo de experiencia no modifica régimen, impuestos ni autorización documental.
- [ ] NCF/e-CF se emite solo mediante el flujo y numeración autorizados.
- [ ] Campos fiscales obligatorios permanecen presentes en modo Simple.
- [ ] El backend valida los permisos y el tenant independientemente de la UI.

## Tablas, dashboard y reportes

- [ ] Filtros principales visibles; secundarios bajo demanda.
- [ ] Tablas mantienen búsqueda, orden, paginación y acciones con teclado.
- [ ] En móvil se muestran primero los datos que orientan una decisión.
- [ ] Cada KPI usa definición consistente con el módulo y su periodo.
- [ ] Reportes marcan estimaciones y excluyen afirmaciones de utilidad contable no soportadas.

## QA y evidencia

- [ ] La prueba usa empresa y datos explícitamente de demo.
- [ ] La captura confirma URL, encabezado y contenido cargado.
- [ ] Se revisan vistas al menos a 1280×720 y 390×844.
- [ ] Se registran errores de consola y solicitudes fallidas.
- [ ] Screenshots no muestran credenciales ni datos de empresas reales.
- [ ] Se recorren creación/edición, cancelación, validación, permisos de solo lectura y vacío.
- [ ] No se reportan tiempos, éxito o porcentajes sin pruebas controladas.

**Estado de la auditoría actual:** no se pudieron marcar verificaciones de runtime. Las capturas preexistentes de facturas, contactos e inventario no pasan el criterio de evidencia porque muestran un 404 o contenido vacío.
