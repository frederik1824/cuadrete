# CUÁDRATE — Guía de marca

**Producto:** CUÁDRATE ERP · **Eslogan:** Tu negocio al día. · **Desarrolla y comercializa:** DevsDesign.
Dominio comercial *previsto*: `cuadrate.cloud` (candidato, sin comprar). Estructura digital propuesta: `cuadrate.cloud` (comercial), `app.` (ERP), `api.` (integraciones), `ayuda.` (soporte). **Nada de esto está publicado.**

> Estado legal: el nombre es una selección **provisional**. No es marca registrada ni se ha confirmado su disponibilidad ante ONAPI. No usar ®, ni números de registro, ni afirmaciones de exclusividad.

## 1. Concepto
Cuadrar las cuentas: un cuadrado de esquinas redondeadas (orden, control) con una marca de verificación (proceso completado, seguridad administrativa). Tono: claro, cercano al mercado dominicano, con nivel de plataforma SaaS empresarial.

## 2. Color (fuente única: tokens `--cq-*` en `client/src/styles.css`)
| Token | Hex | Uso |
|---|---|---|
| `--cq-petrol` | `#132C35` | Marca, botón principal, fondos oscuros, texto de logotipo en claro |
| `--cq-turquoise` | `#36D5BE` | Acento, contorno del símbolo, foco, indicadores |
| Blanco | `#FFFFFF` | Superficies, marca de verificación sobre oscuro |
| `--cq-blue-gray` | `#A8C0C5` | Secundario sobre fondos oscuros |
| `--cq-bg` / `--cq-ink` / `--cq-border` | `#F6F9FA` / `#19323A` / `#DEE8EA` | Fondo, texto, bordes |

Derivados: `--cq-petrol-600/700/500` (hover, active, degradados), `--cq-turquoise-600` (hover), `--cq-turquoise-700 #0B7A6B` (**texto y enlaces sobre blanco**, 5.2:1), `-50/-100/-border` (superficies), `--cq-disabled-*`.
El turquesa puro sobre blanco tiene 1.8:1: úsalo solo en gráficos y decoración, nunca como color de texto. Semánticos (éxito, alerta, error, info) se conservan.
Contrastes verificados: texto/blanco 13.5:1 · secundario 5.0:1 · enlace 5.2:1 · blanco/petróleo 14.6:1 · turquesa/petróleo 7.9:1.
Modo oscuro: fondos petróleo (`#0F2027`, `#15303A`), marca de verificación blanca, enlaces `#7FE6D6`.

## 3. Tipografía
Títulos (h1–h3) y marca: **Manrope** (600–800, SIL OFL, autoalojada en `client/public/fonts/`, variable `--font-display`). Interfaz y textos: **Inter**. Escala de la interfaz sin cambios (13–14 px base).

## 4. Logotipo y variantes (`client/public/brand/cuadrate/`)
| Archivo | Uso |
|---|---|
| `logo-horizontal.svg` / `-dark.svg` | Principal sobre claro / oscuro |
| `logo-vertical.svg` / `-dark.svg` | Portadas, pantallas de bienvenida |
| `logo-compact.svg` / `-dark.svg` | Sidebar (sin eslogan) |
| `isotipo.svg` / `-dark.svg` / `-mono.svg` | Símbolo solo (mono: `currentColor`) |
| `logo-mono.svg` | Una tinta |
| `favicon.svg`, `favicon-32.png` | Pestaña del navegador |
| `app-icon.svg`, `apple-touch-icon.png`, `icon-192/512.png`, `icon-512-maskable.png` | Icono de aplicación y manifest |
| `og-image.png` | Vista previa al compartir |

En la interfaz se usa `components/Brand.tsx` (`CuadrateLogo`, `CuadrateMark`), con texto real. Los SVG estáticos usan `<text>` con `textLength` fijo; para impresión profesional convertir el nombre a trazos con la fuente Manrope.
Hoja de contacto: `docs/branding/assets-sheet.png`.

**Proporciones:** símbolo 64×64; contorno 6.4 (10 %); esquina 13 (≈20 %); marca de verificación trazo 6 con extremos redondeados. **Área de seguridad:** el alto de la marca de verificación (≈ 1/3 del símbolo) en todos los lados. **Tamaños mínimos:** isotipo 16 px (favicon con trazo reforzado), logotipo horizontal 96 px de ancho sin eslogan, 140 px con eslogan.

## 5. Uso correcto e incorrecto
Correcto: versión oscura sobre petróleo o fotos oscuras; versión clara sobre blanco o `#F6F9FA`; monocromática en impresión a una tinta; el nombre siempre **CUÁDRATE** con tilde.
Incorrecto: deformar o rotar; cambiar los colores; poner el logotipo claro sobre fondos medios; turquesa sobre blanco para texto; sombras o contornos extra; escribir "Cuadrate" sin tilde en textos visibles; añadir ® o "marca registrada".
Nombres internos, rutas y archivos usan `cuadrate` sin tilde.

## 6. Relación CUÁDRATE / DevsDesign
DevsDesign es la empresa (no cambia su nombre legal ni sus datos). CUÁDRATE es el nombre del producto.
- Login: "CUÁDRATE — Un producto de DevsDesign" en zona secundaria.
- Sidebar/pie: "CUÁDRATE ERP · Desarrollado por DevsDesign".
- Correos de plataforma: pie con "CUÁDRATE · Tu negocio al día. Un producto de DevsDesign" y el aviso legal de DEVSDESIGN SRL.
- Dashboard sin publicidad de DevsDesign. Las facturas y documentos de cada empresa usan **su** identidad, no la de CUÁDRATE.

## 7. Arquitectura de nombres (propuesta, no son productos disponibles)
CUÁDRATE ERP (existente). Posibles extensiones futuras: POS, Factura, Inventario, Finanzas, Connect, Analytics. No renombrar módulos técnicos.

## 8. Movimiento
Entrada del logotipo en el login (trazo que se dibuja, una vez); hover/active de botón principal; foco turquesa visible; transiciones de menú. Todo respeta `prefers-reduced-motion`. Sin loaders artificiales.
