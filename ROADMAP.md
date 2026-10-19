# Devs_ERP — Análisis de brechas frente a herramienta de referencia (RD) y hoja de ruta

Comparación hecha el 14/10/2026 recorriendo herramienta de referencia (solo lectura) módulo por módulo, el catálogo de reportes y la configuración.
✅ = ya existe en Devs_ERP · 🟡 = parcial · ❌ = falta

## 1. Módulos del menú principal

| Área | herramienta de referencia | Devs_ERP | Qué falta |
|---|---|---|---|
| Ingresos | Facturas de venta | ✅ | Envío por correo/WhatsApp, PDF descargable, comentarios y recordatorios en el documento |
| | Factura rápida | ❌ | Venta express en una pantalla (lo cubre el POS) |
| | Facturas recurrentes | ✅ | Envío automático por correo al generarse |
| | Pagos recibidos | ✅ | Anticipos de clientes (pagos sin factura aplicados después) |
| | Notas de crédito | ✅ | — |
| | **Notas de débito (ventas)** | ❌ | Documento B03/E33 que incrementa una factura |
| | Cotizaciones · Conduces | ✅ | Tipo "Orden de servicio" en conduces |
| Compras | Facturas de proveedor · Pagos · Gastos menores · Pagos recurrentes · NC en compras · Órdenes de compra | ✅ | Anticipos a proveedores |
| | **Recepción de comprobantes e-CF** | ❌ | Recibir e-CF de proveedores, aprobación/rechazo comercial (ACECF) y registro como factura |
| Contactos | Contactos | 🟡 | Varias personas de contacto, estado de cuenta por correo, importar desde Excel |
| Inventario | Productos, valor, ajustes, listas de precios, almacenes, categorías, atributos | ✅ | Imágenes de producto, campos adicionales, kardex, conteo físico |
| | **Gestión de productos** | ❌ | Importación masiva y actualización masiva de precios desde Excel |
| Bancos | Bancos y cajas | ✅ | Multimoneda |
| | **Conciliaciones bancarias** | 🟡 | Hoy solo hay marca "conciliado". Falta: conciliación por período contra saldo del extracto, importar extracto, reporte de conciliación |
| Contabilidad | Catálogo · Entrada de diario · Libro diario | ✅ | Saldos iniciales asistidos, tipos de entrada de diario |
| | **Activos fijos** | ❌ | Registro de activos, depreciación automática mensual, valor en libros |
| | **Complementos contables** | 🟡 | ✅ Cartas de retención. ❌ Cierre contable de resultados, control (bloqueo) de períodos |
| General | **Bandeja de entrada** | ❌ | Notificaciones: facturas por vencer, NCF por agotarse, recurrentes con error |
| | **Mis tareas** | ❌ | Tareas con responsable, fecha y prioridad (lista y tablero) |

## 2. Reportes

| Categoría | En herramienta de referencia | Devs_ERP |
|---|---|---|
| Ventas (7) | Ventas generales, por producto, por cliente, rentabilidad por producto, **por vendedor**, **estado de cuenta por cliente**, **por almacén** | ✅ por producto (con margen), por cliente · ❌ el resto |
| Administrativos (7) | CxC, CxP, **ingresos y compras**, valor de inventario, **transacciones**, **compras**, **reporte anual** | ✅ CxC, CxP, valor de inventario · ❌ el resto |
| Financieros (1) | **Flujo de caja** | ❌ |
| Contables (8) | Estado de resultados, situación financiera, libro diario, **auxiliar por tercero**, balanza de comprobación, movimientos por cuenta, **movimientos agrupados por tercero**, **balanza por tercero** | ✅ 5 · ❌ 3 (por tercero) |
| Fiscales (8) | 606, 607, 608, IT-1, detallado de impuestos, impuestos y retenciones, IR-17, cartas de retención | ✅ 8/8 |
| Para trabajar (2) | **Exportar facturas a Excel**, **informe para el contador** | ❌ |

## 3. Configuración

| Opción | Devs_ERP |
|---|---|
| Empresa, usuarios, numeraciones, impuestos, retenciones, plantillas, centros de costo, e-CF | ✅ |
| **Perfiles y permisos por módulo** (herramienta de referencia tiene usuarios con perfil limitado) | ❌ solo administrador/usuario |
| **Monedas** (facturar en USD con tasa) | ❌ |
| **Vendedores** como catálogo (hoy es texto libre) | ❌ |
| Términos de pago configurables | 🟡 (días en el contacto) |
| **Notificaciones de cobro, plantillas de correo, WhatsApp** | ❌ |
| Campos adicionales en productos | ❌ |
| Configuración de reportes fiscales (cuenta → categoría 606) | 🟡 (por categoría de gasto) |
| Integraciones (API, webhooks) | ❌ |
| Recuperar contraseña, inicio con Google, 2FA | ❌ |

## 4. Otras soluciones del ecosistema

| Solución | Qué es | Alcance mínimo para Devs_ERP |
|---|---|---|
| **POS** | Punto de venta para tiendas y restaurantes | Turnos de caja (apertura con base, cierre con arqueo y diferencia), cuadrícula de productos por categoría y código de barras, cliente "Consumidor final" con B02, pagos mixtos (efectivo, tarjeta, transferencia) y cálculo de cambio, ticket de 80 mm, ingresos/retiros de caja, devoluciones, historial de ventas del turno, todo integrado con inventario, bancos y contabilidad |
| **Nómina** | Nómina electrónica RD | Empleados, salarios, TSS (SFS 3.04%/7.09%, AFP 2.87%/7.10%, SRL), ISR asalariados por escala, regalía pascual, vacaciones, horas extra, volantes de pago, asiento contable, archivo para TSS e IR-3 |
| **Portal de clientes** | Clientes consultan y descargan sus facturas | Enlace público por cliente con estado de cuenta, PDF y (opcional) pago en línea |
| **herramienta de referencia Ventas / tienda** | Catálogo o tienda en línea | Catálogo público de productos con pedido que entra como cotización/orden |
| e-CF avanzado | — | RFCE (resumen de consumo E32 < RD$250,000), tipos E33, E41, E43, E46, E47, aprobación comercial |

## 5. Prioridad recomendada

1. **POS** — mayor impacto en la operación diaria de comercios y restaurantes.
2. **Documentos y cobro**: PDF + envío por correo/WhatsApp, notas de débito, anticipos.
3. **Permisos por perfil** — necesario antes de que varias personas usen el sistema (cajeros del POS).
4. **Conciliación bancaria formal** y **flujo de caja**.
5. **Reportes faltantes**: ventas generales, por vendedor, estado de cuenta, por almacén, auxiliar/balanza por tercero, ingresos y compras, transacciones, reporte anual, exportación Excel.
6. **Nómina** (TSS, ISR, IR-3).
7. **Activos fijos**, cierre contable y bloqueo de períodos.
8. **Gestión masiva de productos** (Excel), multimoneda, vendedores.
9. **e-CF avanzado** (recepción, RFCE, otros tipos).
10. Bandeja de entrada, tareas, portal de clientes, integraciones.
