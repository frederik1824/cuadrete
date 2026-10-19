# Auditoría del tablero principal (16/10/2026)

Método: capturas con Playwright a 1440, 820 y 390 px con datos de demostración, métricas del DOM (tamaños de texto, desbordes, botones cortos,
errores de consola) y las guías de UI/UX Pro Max (jerarquía, escala tipográfica, tablero de datos densos), dataviz (marcas finas, leyenda, sin color único como
significado) y frontend-design (decisiones deliberadas, sin rótulos decorativos).

## Hallazgos
| # | Hallazgo | Severidad |
|---|---|---|
| 1 | Textos cortados con «…» en las tarjetas (Venta neta (sin I…, Al día (12 doc…, Cuentas de b…) | Alta |
| 2 | Rótulos en MAYÚSCULAS que repiten el título (INGRESOS FACTURADOS / Ventas; ANÁLISIS DE RENDIMIENTO / …) | Media |
| 3 | El nombre de la empresa aparece 3 veces (menú, barra superior, cabecera) | Media |
| 4 | Móvil: las 4 tarjetas ocupaban ~1 100 px y empujaban el gráfico a 1 600 px; pestañas de período cortadas («Mes anter») | Alta |
| 5 | Acciones rápidas como texto plano (poca apariencia de botón) | Baja |
| 6 | Gráfico: sin referencia del promedio ni del día pico; eje con «RD$» repetido en cada marca | Media |
| 7 | Filas de paneles con alturas desiguales y huecos | Baja |
| 8 | ~10 tamaños de letra distintos (12, 12.5, 13, 13.5, 14.5, 15, 16.5, 17.5, 22, 24 px) | Media (pendiente, es global) |

## Cambios aplicados
- Etiquetas del desglose se parten en dos líneas en vez de cortarse; importes sin salto de línea.
- Se quitaron los rótulos en mayúsculas redundantes y la insignia duplicada de la empresa.
- Tarjeta de ventas con mini tendencia (sparkline) del período.
- Gráfico diario: día pico resaltado en turquesa, línea punteada del promedio diario, leyenda explícita y eje sin «RD$» repetido.
- Acciones rápidas con borde; filas de paneles con la misma altura y pie anclado.
- Móvil: tarjetas en 2×2 compactas, acciones en 2 columnas, pestañas de período en varias líneas, mini-estadísticas del gráfico en 2×2.

Resultado medido (móvil 390 px): altura de página 5 762 → ~4 985 px; el gráfico pasa de ~1 600 px a ~830 px desde el inicio. Sin errores de consola ni desbordes horizontales en los tres tamaños.

## Segunda pasada (16/10/2026)
- **Últimas facturas en móvil, compacta:** una línea por cliente (nombre recortado), fila más baja, fecha oculta y estado más pequeño. La página móvil baja a ~4 720 px.
- **Modo oscuro revisado** (medición automática de contraste WCAG sobre todo el texto del tablero, en claro y oscuro):
  - Antes: 8 incumplimientos en oscuro (el botón «Mes actual» con texto blanco sobre azul claro: 1.74:1; rojo vencido 2.89:1; verde resultado 3.71:1) y 7 en claro (verde 3.6:1, iniciales de avatar 3.57:1, «Capital de trabajo neto» 4.46:1).
  - Ahora: **0 incumplimientos en ambos temas**, con los colores de estado como variables (`--dash-danger`, `--dash-positive`) que cambian por tema.
  - También: insignia «ERP» oscura, barras de progreso más brillantes y avatares con fondo propio en oscuro.
- Los tamaños de letra se dejan como están (decisión del dueño).

## Pendiente (no se tocó)
- Nada urgente. Los bordes de color superiores de las tarjetas casi no se ven en oscuro (decorativo).

## Panorama visual (16/10/2026, a partir de una imagen de referencia)
Se añadió una fila de gráficos nueva, con **datos reales** ya disponibles (sin cambios en el servidor):
- **Salud financiera** (anillos concéntricos): % por cobrar al día, % por pagar al día y cuánto cubre la liquidez la deuda; al centro, el capital de trabajo.
- **Participación en ventas** (dona): top 5 por productos o por clientes, con total al centro y leyenda en %.
- **Tendencias cortas** (áreas): ventas de los últimos 7 días y compras/gastos de 6 meses.
- Paleta categórica de 5 colores validada con el validador de dataviz (claro y oscuro; solo queda el aviso de contraste de turquesa/ámbar, cubierto con leyendas visibles y porcentajes en texto).
- No se incluyó el mapa de ubicación de compradores de la referencia: el sistema no guarda coordenadas ni provincia de los clientes.
- Botón de modo claro/oscuro visible en la barra superior (ya existía el selector Claro/Oscuro/Sistema dentro del menú del usuario).
