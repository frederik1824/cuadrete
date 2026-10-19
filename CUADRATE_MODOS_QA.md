# CUÁDRATE Modos — Informe de QA

Rama de desarrollo: `fix/modos-codex` (worktree `.worktrees/modos`), a partir de `53a1e03`. Todas las pruebas se hicieron sobre servidores locales aislados (puertos 4810 y 4811, bases temporales; la 4811 es una copia de la base demo "Comercial Aurora SRL"). No se tocó la base oficial ni el servidor :4000. Las pruebas de navegador usan scripts Playwright de `ERP_Video/capture/modos_*.mjs` (fuera del repositorio). Capturas en `docs/modos-qa/`.

## Pruebas automáticas (servidor)
`cd server && npm test` → **89/89** (87 previas + `ui-mode.test.js` + `ui-mode-guards.test.js`). `tsc -b` y `vite build` sin errores en cada lote.
- `ui-mode.test.js`: empresa nueva = advanced/pending=1; preexistente = advanced/0; admin cambia modo; no admin 403; valor inválido 400; aislamiento entre empresas; los datos de negocio no cambian; el payload de sesión no filtra campos sensibles.
- `ui-mode-guards.test.js`: paridad fiscal (mismos subtotal/ITBIS/total, prefijo B02 y avance de secuencia en ambos modos; la numeración no fiscal sigue siendo no fiscal); rutas avanzadas con el mismo estado en Simple y Avanzado; permisos de Cajero y solo lectura idénticos; aislamiento; huella de tablas de negocio, régimen, RNC y secuencias idéntica tras alternar el modo 4 veces; bitácora de cambios sin eventos en rechazos; empresa pendiente opera la API.
- **Prueba de mutación (mía):** insertando temporalmente en el servidor un bloqueo de `POST /warehouses` cuando el modo es simple, `ui-mode-guards.test.js` falla; el código se restauró. Las pruebas detectan un modo que altere rutas.

## Pruebas en navegador (Playwright) — resultados reales
| Área | Resultado |
|---|---|
| Registro → selección | La empresa nueva llega a `/elegir-modo`; cualquier otra ruta redirige allí; flechas del teclado mueven la selección (radiogroup); elegir guarda y va a `/`; reabrir `/elegir-modo` redirige a `/`; el modo persiste al volver a iniciar sesión. |
| Guía (tour) | **Defecto hallado** (la guía se superponía a la selección) → corregido por Codex (Lote 3) y reverificado: ya no aparece sobre la pantalla. |
| Menú | Simple: 9 entradas planas (Inicio, Ventas, Cobros, Caja/Punto de venta, Clientes, Productos, Gastos, Reportes, Configuración). Avanzado: 11 entradas; comparación automática de rutas+etiquetas con el menú original: idéntico. Menú "Nuevo" Simple: 5 acciones. |
| Enlaces directos | Todas las rutas del menú Simple cargan; `/contabilidad/catalogo` (avanzada) sigue accesible en Simple y muestra el aviso descartable. |
| Reportes Simple | 5 esenciales + "Ver todos los reportes". Defecto hallado (encabezado vacío con la lista colapsada) → corregido. |
| Tablero Simple | Con la base demo: Vendido este mes RD$ 868,037.50 y Por cobrar RD$ 1,385,928.00 (RD$ 755,613.00 vencido) = valores de `/reports/summary` y `/reports/dashboard`. Defecto hallado (importes partidos en 2 líneas) → corregido. |
| Formularios | Cliente y producto: el POST a `/api/contacts` e `/api/items` es **idéntico** en Simple y Avanzado. Factura: se crearon dos facturas B01 reales (201), una por modo; el cuerpo del POST tiene el mismo contenido (solo difiere el orden de las claves). Defecto hallado (3 paneles "Más opciones" sueltos) → consolidado. |
| Cambio de modo | Admin cambia desde Configuración y desde el pie del menú, con confirmación; el menú cambia al instante; los totales de `/reports/summary` antes y después son idénticos; persiste al recargar; vuelve a Avanzado. |
| Roles | No administrador: no ve el enlace de cambio; `/configuracion?tab=modo` muestra "Sin permiso"; `PUT /company/ui-mode` → 403. |
| Responsive (390 px) | Sin desborde horizontal en Inicio, Nueva factura, Modo de interfaz y Producto (Simple); pantalla de selección en una columna (revisada por captura desktop y CSS; ver límites). |
| Consola / API | 0 errores de consola y 0 respuestas 4xx/5xx en todos los recorridos anteriores. |
| Contraste | Enlace del pie 5.2:1 en claro y ≈ 9.4:1 en oscuro tras la corrección (había un defecto de ≈ 1.8:1). |

## Revisión adversarial de Codex (solo lectura)
Veredicto de Codex: "needs-attention", un hallazgo **alto**: guardar un producto en Simple podría restablecer `track_inventory` si el producto tiene variantes. **Evaluación de Claude:** la línea `track_inventory: f.type === 'product' && !withVariants ? f.track_inventory : 0` y el estado `withVariants=false` en edición ya existían en la rama base (no la introdujo el modo); en Simple los campos ocultos conservan su estado (`f = item`), de modo que el cuerpo del PUT es el mismo que en Avanzado. No se reprodujo como regresión de los modos, pero **no hay prueba automática** del PUT de edición (mi intento de captura en navegador no logró abrir el modal de edición). Queda como pendiente verificar manualmente la edición de un producto con variantes y de un combo en ambos modos.

## Errores encontrados durante el proceso y su resolución
1. Guía superpuesta en `/elegir-modo` → corregido (Lote 3).
2. Encabezado de reportes vacío en Simple → corregido (Lote 4).
3. Selector Producto/Servicio oculto en Simple, y `MoreOptions` que no se abría al editar (datos asíncronos) → corregidos (Lote 5b).
4. Tres paneles "Más opciones" en la factura → consolidados (Lote 5c).
5. Importes KPI partidos en dos líneas → corregido (Lote 5).
6. Enlace del pie con contraste insuficiente → corregido (Lote 8).
7. Límites del sandbox de Codex: no puede hacer commit (`.git` compartido) ni `vite build`; Claude hizo los commits y las compilaciones.

## No verificado / limitaciones
- Edición de productos con variantes/combos y de documentos ya emitidos con valores en campos ocultos: solo por lectura de código (apertura automática), sin prueba automática ni manual.
- Cobros y gastos desde el modal Simple: se verificó que abren y muestran los campos; **no se guardó un cobro/gasto** en esta QA.
- Punto de venta (`/pos`), e-CF y facturas con retenciones: sin pruebas específicas del modo (no se modificaron).
- Modo oscuro de las pantallas nuevas (selección, formularios Simple, cambio de modo): solo se capturó el tablero; contraste del enlace verificado por cálculo.
- Pantalla de selección en móvil y teclado completo: revisión por CSS/captura de escritorio, sin recorrido táctil.
- Auditoría de accesibilidad automática (axe) no ejecutada.
- La guía de producto en modo Simple: los pasos sin destino se omiten sin error según el código y no hubo errores de consola, pero no se recorrió la guía completa.
- No se probó contra la base real ni en producción.

## Veredicto de QA
Sin defectos abiertos conocidos en lo verificado; pendientes manuales arriba. Ver el veredicto global en el reporte final.
