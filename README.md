# Devs_ERP

Sistema de gestión para PyMEs de República Dominicana: facturación con NCF, cuentas por cobrar y por pagar,
inventario, bancos y reportes fiscales (606, 607, 608 e ITBIS).

## Requisitos
- Node.js 22.5 o superior (usa el módulo integrado `node:sqlite`, sin dependencias nativas)

## Instalación y uso

```bash
npm run install:all   # instala raíz, servidor y cliente
npm run dev           # API en :4000 y frontend en http://localhost:5173
```

Producción (un solo proceso sirve API y frontend en http://localhost:4000):

```bash
npm run build
npm start
```

La base de datos se crea en `server/devs_erp.db` (cámbiala con `DB_PATH`). Puerto configurable con `PORT`.

## Módulos

| Módulo | Funcionalidad |
|---|---|
| Inicio | Resumen del negocio por período: por cobrar/pagar (vigentes y vencidas), impuestos, productos vendidos, devoluciones, clientes con ventas, gráfico de ventas |
| Ingresos | Facturas de venta (B01/B02/B14/B15, e-CF E31/E32/E44/E45, pago recibido, retenciones, pie de factura, borradores), **facturas recurrentes**, pagos recibidos, notas de crédito, cotizaciones, **conduces** (descuentan inventario y se convierten en factura), órdenes de venta |
| Compras | Facturas de proveedor con NCF, pagos y gastos directos, **gastos menores B13** (pago inmediato), **pagos recurrentes**, notas de crédito en compras, órdenes de compra |
| Contactos | Clientes/proveedores con RNC/Cédula, provincias, plazo de pago, comprobante y **lista de precios** predeterminados |
| Inventario | Productos, servicios, **combos** (descuentan sus componentes), **variantes** por atributos, **almacenes** con transferencias y existencias por almacén, venta en negativo opcional, costo promedio, ajustes, **listas de precios** (valor o porcentaje) |
| Bancos | Resumen, ingresos vs. gastos, depósitos, retiros, transferencias, conciliación |
| Contabilidad | Catálogo de cuentas, asientos automáticos, entradas de diario, libro diario, libro mayor, **centros de costo** |
| Reportes | Ventas, cuentas por cobrar/pagar, valor de inventario (por almacén), balance general, estado de resultados (por centro de costo), balance de comprobación, 606/607/608 (CSV y TXT), ITBIS |
| Configuración | Empresa, numeraciones/NCF, **facturación electrónica**, **plantillas de impresión** (logo, color, 3 diseños, firmas), impuestos, categorías de gasto, centros de costo, usuarios |

## Facturación electrónica (e-CF)

1. Configuración → Facturación electrónica: sube el certificado `.p12`, su contraseña y elige el ambiente (Pruebas, Certificación o Producción).
2. Al habilitarla se activan las numeraciones E31, E32, E34, E44 y E45.
3. En cada comprobante electrónico: **Firmar** (XMLDSig RSA-SHA256, genera el código de seguridad y el QR), **Enviar a la DGII** y **Consultar estado**.

La generación del XML y la firma están verificadas localmente (la firma se valida con el certificado). El envío usa los
servicios publicados por la DGII (semilla → token → recepción → consulta por TrackId) y **no ha sido probado contra la DGII**:
valídalo primero en el ambiente de Pruebas y completa el proceso de certificación como emisor electrónico. Las URL base se pueden
cambiar con la variable `DGII_BASE`.

## Línea gráfica (DevsDesign)

| Token | Color | Uso |
|---|---|---|
| `--brand` | `#002D5D` azul marino | Botones principales, títulos, avatar, gráficos |
| `--accent` | `#58CACA` turquesa | Menú activo, pestañas, bordes destacados, gráficos |
| `--accent-600` | `#187A7A` turquesa oscuro | Enlaces y texto turquesa (contraste AA sobre blanco) |

- No uses texto blanco sobre `#58CACA` (contraste 2:1); sobre turquesa usa texto azul marino.
- Recursos en `client/public/brand/`: `logo-devsdesign.png` (logo completo optimizado), `icon.svg` (símbolo `</>`, favicon y menú contraído) e `icon-light.svg` (para fondos oscuros). El original está en `logo.png`.
- Tipografías: Inter (interfaz) y Saira (marca "DEVSERP").

## Arquitectura
- `server/` — Express 5 + SQLite (`node:sqlite`). Multiempresa: cada registro lleva `company_id`.
  Autenticación por token (scrypt para contraseñas). Toda operación que afecta saldos o inventario corre en transacción (reentrante con SAVEPOINT).
  Las facturas y pagos recurrentes se procesan al iniciar el servidor y cada hora.
- `client/` — React 18 + Vite + TypeScript, React Router, Recharts, iconos Lucide.

Los archivos TXT de la DGII siguen la estructura de los formatos de envío; valídalos con la herramienta de
pre-validación de la DGII antes de enviarlos.
