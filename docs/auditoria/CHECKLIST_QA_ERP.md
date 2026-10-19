# Checklist de QA — Devs_ERP

Cómo ejecutar cada verificación con `playwright-cli` (comandos reales de la skill). Una tarea **no se cierra** sin evidencia (captura o salida) guardada en `docs/auditoria/evidencias/<lote>/`.

## 0. Preparación (siempre en copia aislada)

```bash
cd server && PORT=4200 DB_PATH=/tmp/qa.db node src/index.js          # API de prueba
cd client && WEB_PORT=5175 API_URL=http://localhost:4200 npx vite     # web de prueba
playwright-cli -s=qa open --browser=chromium http://localhost:5175/registro
```
Crear empresa con datos demo y cargar datos por API (facturas a crédito, una vencida, cobro parcial, anticipo, notas, POS, usuario cajero). **Nunca** usar `:4000` ni `server/devs_erp.db`.

Comandos base: `playwright-cli resize <w> <h>`, `goto`, `snapshot`, `screenshot --filename=…`, `eval`, `run-code --filename=…`, `console`, `requests`, `state-save/state-load`.

## 1. Pruebas automáticas (todas las tareas)
- [ ] `cd server && npm test` → 0 fallos
- [ ] `cd client && npx tsc -b` → sin errores
- [ ] `cd client && npx vite build` → sin avisos nuevos

## 2. Barrido de regresión (cada lote)
Ejecutar el barrido (script de la auditoría, 58 rutas) en 375, 768, 1366, 1920 y 5120 px:
- [ ] Errores de consola = 0 · Respuestas API ≥ 400 = 0 (salvo pruebas negativas esperadas)
- [ ] Scroll horizontal de página = 0 en todas las rutas
- [ ] Botones sin nombre accesible = 0
- [ ] Campos sin etiqueta = 0 (tras COR-07)
- [ ] Fuentes distintas de Inter/Saira/monoespaciada = 0 (tras COR-05)

## 3. Visuales por pantalla (comparar antes/después con capturas)
| Pantalla | Qué mirar |
|---|---|
| Facturas / compras / cotizaciones / pedidos (lista) | Tarjetas KPI en fila, valor destacado, filtros alineados, totales de pie |
| Factura (detalle) | Barra de acciones en ≤ 2 filas, menú "Más acciones" con teclado, KPI, documento imprimible |
| Nueva factura | Línea de ítems sin scroll horizontal a 1024 px; tarjetas por línea en 375 px |
| Períodos contables | Badges con color; KPI; botones "Cerrar mes" |
| Contactos / Inventario / Bancos | KPI, badges de stock/validación, tablas |
| Tablero | KPI, gráfico legible, listas |
| POS | Escritorio: cuadrícula + carrito; móvil: panel inferior plegable; botones ≥ 44 px |
| Configuración → Usuarios | Sin desborde a 375 px |
| 404 | CTA de regreso |

## 4. Responsive (matriz mínima)
375×812 · 768×1024 · 1366×768 · 1920×1080 · 2560×1440 · 5120×1440 — por cada una: menú lateral usable, tablas con scroll interno (no de página), modales dentro del viewport, acciones visibles.

## 5. Accesibilidad
- [ ] Tab recorre: menú → buscador → contenido → modales sin perder el foco; el foco se ve en todos los controles
- [ ] Escape cierra solo el modal superior y devuelve el foco al disparador
- [ ] Formularios: cada campo tiene nombre accesible; errores en `role="alert"`
- [ ] Objetivos táctiles ≥ 44 px a 375 px
- [ ] Contraste AA de texto sobre turquesa/estados (herramienta de contraste; hoy **no medido**)

## 6. Funcionales de seguridad
- [ ] 6 logins fallidos seguidos → 429 y mensaje en español (COR-02)
- [ ] Sesión con `expires_at` vencido → 401 y redirección a `/login` (COR-03)
- [ ] Rol cajero: 403 en `/sales`, `/reports`, `/contacts`, `/bank-accounts`, `/users`, `/accounting`; 200 en `/pos`
- [ ] Empresa nueva con `demo:true`: factura B01 a cada cliente demo → 201 (COR-01)

## 7. Rendimiento
- [ ] Build: chunk inicial ≤ 400 kB, sin aviso > 500 kB (COR-09)
- [ ] 0 peticiones a Google Fonts (COR-10)
- [ ] Lista con 1 000 documentos: render < 200 ms, paginación operativa (COR-11)
- [ ] Medir con `playwright-cli run-code` + `performance.getEntriesByType` **sobre el build de producción**, no el servidor de desarrollo

## 8. Cierre de tarea
Una tarea pasa a *Verificada* solo si: pruebas automáticas OK + barrido sin regresiones + capturas antes/después + criterio de aceptación de `BACKLOG_CORRECCIONES.md` demostrado + revisión de código por un agente distinto al autor.
