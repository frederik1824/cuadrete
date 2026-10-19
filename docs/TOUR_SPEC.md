# Recorrido tutorial para usuarios nuevos — plan y especificación (Lote T1)

## 1. Objetivo y principios

Que una persona que entra por primera vez entienda en **menos de 3 minutos** dónde está cada cosa y cómo emitir su primera factura, sin leer manuales. Principios:

- **Voluntario y reanudable:** se puede saltar, pausar y volver a ver cuando se quiera; nunca bloquea el trabajo.
- **Contextual:** una guía breve de bienvenida y guías cortas por módulo que se ofrecen **la primera vez que se visita cada módulo**, no un tour largo de golpe.
- **Según permisos:** solo se muestran pasos de lo que la persona puede usar (un cajero no ve pasos de contabilidad). Los elementos ocultos se omiten sin error.
- **Progreso por usuario, en el servidor** (no solo `localStorage`): sigue al usuario entre dispositivos; cada usuario invitado hace su propio recorrido.
- **Honesto y breve:** textos en español, 1–2 frases por paso, sin promesas de marketing. Máx. 7 pasos por guía.
- **Accesible y responsive:** teclado completo, foco gestionado, lector de pantalla, `prefers-reduced-motion`, funciona a 375 px.
- **Sin dependencias nuevas:** motor propio (foco/«spotlight» + globo de ayuda).

## 2. Catálogo de guías (`client/src/tours/`)

Cada guía: `{ id, title, summary, route?, requires?: permiso, steps[] }`; cada paso: `{ id, target (selector [data-tour="…"]), title, body, placement, route?, beforeShow?, requires? }`. El contenido vive en archivos de datos legibles, fáciles de editar.

1. **`bienvenida`** (automática, una vez, tras aceptar los documentos legales y si no hay otra guía en curso): barra lateral y cómo se organiza el menú · búsqueda global (⌘K) · botón **Nuevo** (accesos rápidos) · tablero con sus indicadores · menú de la empresa/usuario (Mi perfil, Mi plan, Ayuda, soporte) · lista «Primeros pasos» · cierre con enlaces a las otras guías.
2. **`facturacion`**: lista de facturas y filtros · **Nueva factura** · elegir cliente · agregar ítems · tipo de comprobante (NCF) · guardar y registrar un cobro · enviar/imprimir.
3. **`contactos`**: directorio, crear cliente/proveedor, validación de RNC/cédula, importar desde archivo.
4. **`inventario`**: productos y servicios, existencias, almacenes, ajustes de inventario, importar.
5. **`pos`**: abrir turno, cobrar, cierre de caja (solo con permiso `pos`).
6. **`reportes`**: centro de reportes, reportes fiscales (606/607/608), exportar y enviar al contador.
7. **`configuracion`**: datos de la empresa y logo, usuarios e invitaciones, perfiles y permisos, importar datos, respaldos/privacidad (solo administradores).
Las guías 2–7 se **ofrecen** (aviso no intrusivo con «Ver guía» / «Ahora no» / «No volver a mostrar») la primera vez que se visita su pantalla, solo si la persona tiene acceso.

## 3. Motor (cliente)

- `TourProvider` (contexto) + `TourOverlay`: máscara con recorte sobre el elemento objetivo (sin bloquear el scroll de fondo innecesariamente), globo posicionado con `getBoundingClientRect`, reposicionamiento en `resize`/`scroll`/cambios de layout, `scrollIntoView` suave, flecha hacia el objetivo, indicador de progreso («Paso 3 de 6»), botones **Anterior / Siguiente / Saltar guía / Terminar**, `Esc` cierra (pregunta si desea reanudar luego), flechas ← → navegan, `Tab` atrapado dentro del globo (`role="dialog"`, `aria-labelledby`, `aria-describedby`, `aria-live="polite"`), devuelve el foco al elemento que lo tenía.
- **Si un objetivo no existe** (permiso, pantalla distinta, menú colapsado): esperar hasta 1,5 s con reintentos; si sigue ausente, **saltar el paso** sin error; si faltan todos, cerrar la guía como `skipped` silenciosamente.
- **Navegación entre pantallas:** un paso con `route` navega (React Router) y espera a que el objetivo aparezca; al volver a otra ruta durante una guía la guía se pausa (no se rompe).
- **Móvil (≤ 900 px):** el globo es una hoja inferior fija; si el objetivo está en la barra lateral, `beforeShow` abre el menú y se cierra al avanzar.
- **No iniciar** guías sobre: el aviso de documentos legales, pantallas públicas (login/registro/legal/landing), el panel de plataforma ni mientras haya otro modal abierto.
- Anclas: añadir atributos `data-tour="…"` estables en `Layout.tsx` (sidebar, ítems del menú por módulo, búsqueda, botón Nuevo, chip de empresa/usuario), `Dashboard.tsx` (KPIs, lista Primeros pasos), `Docs.tsx`/`DocForm.tsx`, `Contacts.tsx`, `Items.tsx`, `Inventory.tsx`, `Pos.tsx`, `Reports.tsx`, `Settings.tsx`. Cambios **mínimos y localizados** (solo atributos), sin reestructurar los componentes.
- **Centro de guías:** entrada «Guías y ayuda» en el menú de usuario → panel/lista con cada guía (título, resumen, duración estimada, estado: Nueva / En curso / Completada / Omitida), botón **Ver / Reanudar / Repetir**, y enlace a «Soporte» (tickets). Banner pequeño en el tablero «Continúa tu recorrido» si hay una guía en curso.
- Estilos: archivo `client/src/tours/tour.css` con tokens existentes, diseño blanco/claro (globo blanco, borde fino, sombra suave, acento marino #002D5D; **sin fondos oscuros** salvo la máscara translúcida de enfoque, que es neutra), llaves balanceadas, sin estilos en línea nuevos.

## 4. Servidor

- Tabla `tour_progress (user_id, tour_id, status 'new'|'in_progress'|'completed'|'skipped'|'dismissed', step INTEGER, updated_at, PRIMARY KEY (user_id, tour_id))`; entra en exportación y purga por esquema (`server/src/legal.js` ya descubre tablas; el test `legal-purge.test.js` debe seguir pasando) y en el barrido de aislamiento.
- `GET /api/tours` → progreso del usuario autenticado (solo el suyo); `PUT /api/tours/:id {status, step}` valida `id` contra la lista conocida (`^[a-z0-9-]{1,40}$`), `status` permitido y `step` entero 0–50; upsert; **sin permiso especial** (cualquier usuario autenticado, también en solo lectura de suscripción: exención en `server/src/subscription.js` y `server/src/permissions.js`).
- `/auth/me` NO se infla; el cliente consulta `/api/tours` una vez tras iniciar sesión.
- Pruebas `server/test/tours.test.js`: upsert y lectura; aislamiento entre usuarios y empresas; validación de `id`/`status`/`step`; usuario en solo lectura puede guardar progreso; la purga de empresa borra su progreso.

## 5. Contenido y verificación

- Los textos de cada paso se redactan en español claro, tuteo, sin jerga; mencionan el nombre real de los botones (verificar contra la interfaz).
- Verificación obligatoria en navegador (la hago yo al recibir): recorrer `bienvenida` con administrador y con un perfil Cajero (los pasos de módulos sin acceso se omiten), repetir desde el Centro de guías, saltar y reanudar, 375 px, teclado, `prefers-reduced-motion`, que el globo no tape el objetivo y que no haya errores de consola.

## 6. Fuera de alcance

Videos, analítica de embudos por paso, tours multi-idioma, guías para el panel de plataforma, edición de guías desde la interfaz.
