# Principios de simplicidad UX para CUÁDRATE

Documento de principios derivados de la revisión estática de la arquitectura y capturas existentes. La comparación con herramienta de referencia quedó pendiente porque su sesión de navegador no fue accesible; estos principios son recomendaciones propias, no observaciones atribuidas a herramienta de referencia.

## Producto

1. **Una tarea principal por pantalla.** Priorizar “Vender”, “Registrar gasto” o “Agregar producto” sobre catálogos de opciones.
2. **Mostrar lo necesario para decidir.** Cada cifra debe indicar periodo, significado y, cuando aplique, si es saldo, venta emitida, cobro o estimación.
3. **Progresión, no desaparición.** Mover configuración y atributos avanzados a secciones expandibles o pasos posteriores. Mantenerlos encontrables.
4. **Vocabulario cotidiano primero.** Acompañar términos fiscales/contables con una explicación breve en contexto, sin cambiar la etiqueta legal del documento.
5. **Una acción primaria clara.** Reservar color/tamaño de énfasis para la próxima acción; dejar acciones destructivas y raras en menús contextuales.
6. **Retroalimentación visible.** Indicar carga, guardado, errores accionables y estado vacío con CTA apropiada.
7. **Coherencia responsive y accesible.** Orden lógico de lectura, foco visible, etiquetas, contraste y objetivos táctiles adecuados.

## Reglas para una posible experiencia Simple

- Navegación directa centrada en Inicio, Ventas, Clientes, Productos, Gastos, Caja y Reportes esenciales, acorde a módulos que ya existen.
- Dashboard compacto: ventas en periodo, cobros pendientes, gastos, alertas de inventario y caja, solo cuando esos datos estén respaldados por endpoints y definiciones actuales.
- Acción de venta guiada que reutilice los servicios y validaciones existentes; no construir una segunda lógica de venta.
- Formularios con campos esenciales primero y detalles opcionales bajo demanda.
- Filtros secundarios plegados; búsqueda y estado/periodo principal a la vista.
- Accesos a capacidades avanzadas con nombres descriptivos, no como botones crípticos ni ocultamiento permanente.

## Separación de conceptos

La experiencia de interfaz no es plan comercial, permiso, régimen fiscal, obligación tributaria ni autorización de documentos. Ningún modo debe inferir ITBIS, NCF/e-CF o exenciones. Los permisos y controles de servidor deben seguir decidiendo qué acciones están autorizadas.

## Métricas a recoger cuando exista sesión

Registrar por tarea y modo: campos visibles antes de expandir, pasos hasta pantalla de revisión, pasos de confirmación, opciones principales expuestas, errores de validación, uso de ayuda y abandono. Hacer pruebas con comerciantes representativos antes de llamar a un flujo “intuitivo”. No fijar metas porcentuales sin baseline.
