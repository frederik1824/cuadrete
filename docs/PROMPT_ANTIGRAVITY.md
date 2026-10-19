# Prompt para Antigravity — revisión de interfaz de Devs_ERP

Copia todo lo que está debajo de la línea en Antigravity, con la carpeta del proyecto abierta.

---

Eres el responsable de la calidad de la interfaz de **Devs_ERP**, un ERP para PyMEs de República Dominicana (facturación con NCF/e-CF, POS, inventario, bancos, contabilidad). Trabajas en equipo con otro agente que construye funciones nuevas en el backend y el frontend; tu trabajo es **pulir la interfaz existente sin romper nada**.

## Proyecto
- Carpeta: `~/Downloads/Desarrollo/Devs_ERP`
- Frontend: `client/` — React 18 + Vite + TypeScript, React Router, Recharts, iconos lucide-react. Estilos en un solo archivo `client/src/styles.css` (clases utilitarias propias: `.btn`, `.card`, `.grid g2/g3`, `.table`, `.modal`, `.seg`, `.badge`, etc.). Componentes base en `client/src/components/ui.tsx`.
- Backend: `server/` (Express + SQLite). **No lo modifiques.**
- Lee primero `README.md`, `ROADMAP.md`, `docs/POS_SPEC.md` y `docs/FASE3_SPEC.md`.

## Cómo trabajar
1. Crea una rama nueva desde la actual: `git checkout -b ui-pulido`. Haz commits pequeños por tema con mensajes en español. No hagas merge ni push.
2. Para ver la app sin tocar la base de datos real, levanta una copia aislada:
   - API: `cd server && PORT=4100 DB_PATH=/tmp/devs-ui.db node src/index.js`
   - Web: `cd client && WEB_PORT=5174 API_URL=http://localhost:4100 npx vite`
   - Abre http://localhost:5174/registro, crea una empresa marcando **datos de demostración**, configura una caja en *Punto de venta → Cajas* y genera algunas ventas, facturas, notas y anticipos para tener datos.
   - **No uses el puerto 4000 ni `server/devs_erp.db`**: es el sistema que usa el negocio.
3. Antes de cada commit: `cd client && npx tsc -b` sin errores. Al final: `cd server && npm test` debe seguir pasando.

## Reglas de diseño (obligatorias)
- Línea gráfica DevsDesign: **fondos siempre blancos o gris muy claro**, nunca fondos oscuros ni modo oscuro. Azul marino `--brand #002D5D` para acciones principales y títulos; turquesa `--accent #58CACA` para estados activos y detalles; `--accent-600 #187A7A` para texto turquesa. Nunca texto blanco sobre turquesa.
- Tipografía Inter; marca "DEVSERP" en Saira. Usa los tokens de `:root` en `styles.css`; no metas colores sueltos.
- Todo el texto visible en **español de República Dominicana**. Montos en formato `RD$ 1,234.56`; fechas `dd/mm/aaaa`.
- No cambies rutas, nombres de endpoints ni la forma de los datos que se envían a la API. No agregues librerías de UI (ni Tailwind, ni MUI, etc.).
- Debe funcionar en escritorio (1280 px), laptop (1024 px), tablet (768 px) y teléfono (375 px) sin scroll horizontal de la página.

## Problemas ya detectados (corrígelos primero)
1. **Vista de documento** (`client/src/pages/Docs.tsx`, `DocView`): la barra de acciones tiene demasiados botones (Anular, Editar, Imprimir, PDF, Enviar, WhatsApp, enlace, Nota de crédito, Nota de débito, Aplicar anticipo, Registrar cobro) y se parte en 3 filas. Deja visibles la acción principal (Registrar cobro / Emitir) y 2–3 secundarias (PDF, Enviar, WhatsApp) y agrupa el resto en un menú "Más acciones" accesible con teclado.
2. **POS** (`client/src/pages/Pos.tsx` y la sección "Punto de venta" de `styles.css`):
   - En el carrito, los nombres largos se cortan ("Mouse inalá…"); permite 2 líneas.
   - En pantallas < 900 px el carrito debe ser un panel inferior fijo y plegable con el total y el botón Cobrar siempre visibles.
   - Los botones y casillas deben medir al menos 44 px de alto (uso táctil).
   - Indica visualmente cuando un producto se agrega (breve resaltado de la línea), sin animaciones largas.
3. **Montos negativos** salen como `RD$ -600.00`; deben verse `-RD$ 600.00` o `(RD$ 600.00)` de forma consistente en toda la app (`client/src/lib/format.ts`, función `money`).
4. **Modales anidados**: al presionar Escape en un diálogo de confirmación que está sobre otro modal se cierran los dos (`Modal` y `useConfirm` en `ui.tsx`). Solo debe cerrarse el de arriba. Además, el foco debe quedar atrapado dentro del modal abierto y volver al botón que lo abrió.
5. **Horas en UTC**: la base guarda `created_at` en UTC (`YYYY-MM-DD HH:MM:SS`). En el POS ya se convierte a hora local; busca otros lugares que muestren horas (`created_at`, `opened_at`, eventos e-CF, historial de envíos) y usa un helper común en `format.ts`.
6. **Formulario de documentos** (`DocForm.tsx`): la tabla de líneas genera scroll horizontal a 1024 px. Reorganízala para que quepa (por ejemplo, impuesto debajo de la descripción en pantallas medianas, tarjetas por línea en móvil).

## Después, haz una auditoría completa de la interfaz
Recorre **todas** las pantallas (menú lateral completo, Configuración, Reportes, POS, modales de cobro, anticipos, envío por correo) en los 4 tamaños y revisa:
- Consistencia: espaciados, alturas de botones e inputs, títulos de página, estados vacíos, mensajes de carga y error, badges de estado.
- Accesibilidad: contraste AA, `aria-label` en botones de solo ícono, orden de tabulación, foco visible, etiquetas en todos los campos.
- Usabilidad: acciones destructivas siempre con confirmación, mensajes de error claros en español, botones deshabilitados con explicación (title), atajos útiles (Enter para guardar en modales, F2/F4 en el POS si aporta).
- Rendimiento percibido: listas largas, búsquedas con debounce, saltos de diseño al cargar.

Corrige lo que sea claramente de interfaz. **No implementes funciones nuevas de negocio**; en su lugar, anótalas.

## Entregables
1. Commits en la rama `ui-pulido`.
2. Un archivo `docs/UI_AUDITORIA.md` con:
   - Tabla de hallazgos: pantalla · problema · severidad (alta/media/baja) · estado (corregido / pendiente) · archivo.
   - Capturas o descripción del antes/después de los cambios principales.
   - **Funciones que faltan** desde el punto de vista de un usuario dominicano (comercio, contador, cajero) con prioridad sugerida. Revisa `ROADMAP.md` para no repetir lo que ya está listado y marca lo que sea nuevo.
   - Cualquier problema del backend que hayas visto (no lo corrijas, solo descríbelo con pasos para reproducirlo).
3. Un resumen final corto: qué cambiaste, qué quedó pendiente y cualquier decisión de diseño que el equipo deba aprobar.
