# Propuesta: estilo visual «FLOX» sobre la estructura actual de CUÁDRATE

Estado: propuesta del 2026-10-22, **solo para prueba local**. No se sube ni se despliega sin autorización del propietario. Referencia visual: shot «Freelancer Management Dashboard | FLOX» (Techwitpro, Dribbble); se toma el **lenguaje visual** (color, iconos, sombras, formas), no su logo ni su nombre. Maqueta: lienzo «Estilo FLOX en CUÁDRATE», tercera pantalla («PROPUESTA · FLOX con menú lateral»).

## Qué NO cambia (estructura)
Menú lateral con sus secciones y submenús, barra superior (búsqueda, notificaciones, «Nuevo», selector de empresa), rutas, modos Simple/Avanzado, tablas y formularios existentes, textos, lógica, servidor, e-CF. Ningún componente se mueve de sitio.

## Qué cambia (solo apariencia)
### 1. Color
| Token | Claro | Oscuro (propuesto) |
|---|---|---|
| Fondo de página `--bg` | `#E9ECF4` | `#0B1020` |
| Superficie / tarjeta `--surface`, `--card` | `#FFFFFF` | `#131A2E` |
| Superficie 2 `--surface-2`, `--slate-100` | `#F1F3F9` | `#1B2440` |
| Línea `--line` | `#DDE2EE` | `#28325A` |
| Texto `--ink` | `#05070D` | `#EEF1FA` |
| Texto atenuado `--muted` | `#39465C` | `#A4AFCB` |
| Acción principal `--primary`, `--link` | `#1350EC` | `#6C93FF` |
| Hover | `#0B36B0` | `#8FADFF` |
| Primario suave `--primary-light` | `#E6ECFE` | `#1A2548` |
| Acento decorativo (lila) `--accent` | `#8E7CF3` (suave `#D9D1FB`) | `#A99BFF` |
| Estados: verde / ámbar / rojo | texto `#0E5F36` `#7A4306` `#8F2111` sobre `#D8F3E3` `#FDE9C7` `#FBD9D4` | derivados claros sobre fondos oscuros |
Contrastes calculados ≥ 4.5:1 para texto de estado y botón primario en ambos temas (se comprueban de nuevo en la implementación).

**Decisión del propietario #1:** el acento pasa de teal/jade a **azul** (`#1350EC`). Es lo que hace que se parezca al shot, pero cambia la identidad de color. El logo de CUÁDRATE se conserva tal cual; si se prefiere, se puede mantener el teal como acento y adoptar solo formas, sombras e iconos (opción B).

### 2. Formas y sombras
- Tarjetas: radio 28 px (hoy 12–16), sombra única suave `0 10px 30px rgba(40,50,90,.07)`; sin bordes duros (en oscuro, anillo de 1 px `#28325A`).
- Botones: forma de **píldora**; el primario con sombra de color `0 8px 18px rgba(19,80,236,.28)`.
- Campos de búsqueda y filtros: píldora con fondo `#F4F6FB` y anillo interior `#DDE2EE`.
- Chips/filtros: píldoras; el activo en negro `#05070D` (como el shot) o azul suave.
- Etiquetas de estado: píldoras pastel con texto oscuro (mismos significados: verde = bien, ámbar = aviso, rojo = vencido, gris = neutro/devuelta).

### 3. Iconos
Se mantienen los iconos actuales (lucide), con trazo 2 px redondeado y, como en el shot, **sobre cuadros tintados** de 34–40 px con radio 11–13 px: gris azulado en reposo, azul sólido con icono blanco para el elemento activo del menú, tonos suaves por categoría en las tarjetas KPI (azul, ámbar, lila, gris). No se cambia de librería.

### 4. Menú lateral (misma estructura)
Fondo blanco con sombra lateral suave en lugar de borde; encabezados de sección en mayúsculas pequeñas; el elemento activo es una píldora azul suave con su icono en cuadro azul; la tarjeta de empresa pasa a fondo `#F1F3F9` redondeado. Colapsado (modo mini) conserva los cuadros de icono.

### 5. Gráficos
Las series del tablero adoptan el azul y el lila; las barras diarias pasan a **barras con extremos redondos** (gris suave y una destacada en degradado lila). Es solo estilo; los datos y ejes no cambian.

### 6. Tipografía
Se mantiene Inter/Manrope (no se descarga ninguna fuente nueva). La maqueta usa DM Sans solo como aproximación al shot.

## Fases (cada una en rama local, con capturas antes/después y sin subir nada)
1. **Variables:** valores de color, radios y sombras en los bloques de variables (claro y oscuro, incluida la preferencia del sistema).
2. **Botones, tarjetas y menú lateral:** sustituir colores fijos por variables; píldoras; sombras; cuadros de icono.
3. **Tablas, formularios y etiquetas:** campos, chips, estados.
4. **Notificaciones, POS, modales, login y gráficos.**
5. **Revisión final:** contraste, móvil, modo oscuro, capturas completas.
Método ya probado con la paleta A: Claude escribe las instrucciones y revisa; Codex implementa; verificación con servidor temporal y capturas reales.

## Prueba local
Rama nueva `design/estilo-flox-fase1`, creada desde `fix/factura-devuelta-estado` (no desde la paleta A: son alternativas excluyentes). Servidor temporal con base desechable; nada toca producción ni se empuja a GitHub. Para volver atrás basta cambiar de rama.

## Riesgos
- Cambio de identidad de color (decisión #1).
- Los colores escritos a mano son ~600 `#hex`: sin las fases 2-4 la mezcla se verá desigual (ya ocurrió con la paleta A en la fase 1).
- Contraste en modo oscuro con el azul: se valida con cifras, no a ojo.

## Criterios de aceptación de la prueba
Estructura intacta (mismo menú, mismas rutas, mismos textos); contraste AA en texto y estados; modo claro y oscuro coherentes; móvil sin desbordes; sin cambios fuera de `client/src/styles.css` (y, solo si hace falta, tokens de gráficos); `npm run build` limpio; suite del servidor intacta.
