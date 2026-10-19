# Arquitectura de modos de CUÁDRATE

Este documento describe la implementación presente en esta rama. El modo determina la presentación de navegación, tablero y algunos formularios; no modifica permisos ni comportamiento contable o fiscal.

## Persistencia y API

La tabla `companies` tiene `ui_mode TEXT NOT NULL DEFAULT 'advanced'` y `ui_mode_pending INTEGER NOT NULL DEFAULT 0`. La migración aditiva de `server/src/db.js` aplica esos valores predeterminados a las empresas existentes. El registro (`POST /api/auth/register`) crea la empresa nueva con `ui_mode='advanced'` y `ui_mode_pending=1`; así el administrador elige una experiencia al iniciar. La elección guarda un modo válido (`simple` o `advanced`) y pone `ui_mode_pending=0`.

- `GET /api/company` devuelve los campos de modo junto con los datos de empresa y filtra por `req.cid`.
- `PUT /api/company/ui-mode` exige `requireAdmin`, valida el modo, actualiza solo la empresa de `req.cid` y devuelve los dos campos.
- `POST /api/auth/register` es el único flujo que marca una selección inicial pendiente.
- `GET /api/auth/me` incluye `ui_mode` y `ui_mode_pending` en la empresa de la sesión. El payload de sesión usa una lista explícita de columnas.

Ninguna ruta de negocio se condiciona por el modo. La API conserva permisos y aislamiento multiempresa existentes.

## Cliente y navegación

`client/src/lib/mode.ts` expone `useUiMode()`: deriva el modo de la empresa del contexto de autenticación, informa si el usuario puede cambiarlo (rol administrador) y realiza el `PUT` para guardar la preferencia y actualizar el contexto. `client/src/lib/navigation.tsx` define `ADVANCED_NAV` (menú completo) y `SIMPLE_NAV` (menú reducido). El modo Simple oculta opciones de navegación, pero no elimina las rutas: los enlaces directos a pantallas avanzadas siguen siendo utilizables, sujeto a los permisos normales.

En `App.tsx`, `Private` redirige a `/elegir-modo` cuando el usuario administrador tiene `ui_mode_pending=1`; permite esa ruta solo durante la selección pendiente. Si no hay selección pendiente, `/elegir-modo` vuelve al inicio. La ruta raíz muestra `SimpleDashboard` en modo Simple y el tablero existente en Avanzado.

## Tablero Simple y fuentes

`SimpleDashboard` consulta endpoints de reportes existentes:

- `/reports/summary?from=…&to=…` para ventas de hoy, del mes y la serie semanal.
- `/reports/dashboard` para total y vencido por cobrar, gastos del mes, ventas recientes e inventario bajo.
- `/reports/receivables` para cobros próximos.

Las acciones rápidas usan las rutas existentes y se filtran con `useCan()` antes de mostrarse. El gráfico semanal se renderiza con `SimpleSalesChart`. No se introducen cálculos contables propios en el tablero.

## Formularios, aviso y cambio

`MoreOptions` permite mostrar campos secundarios en formularios simplificados. Los controles permanecen montados dentro del panel oculto, de modo que su estado del formulario no se descarta al cerrar “Más opciones”. `DocForm` también agrupa campos para la factura Simple; la vista previa sigue usando el flujo existente.

`Layout` presenta un aviso al navegar por una pantalla avanzada mientras se usa Simple. Ese aviso orienta al usuario; no impide el acceso. El pie del menú incluye el enlace para cambiar de modo.

`ModeSwitcher`, en Configuración, muestra el modo actual y ofrece el cambio al otro modo. Confirma la acción, advierte que no cambia datos, permisos ni obligaciones fiscales, llama al hook y vuelve al inicio. El servidor limita el cambio a administradores.

La guía (`TourProvider`) no se inicia en la pantalla de selección inicial y respeta `prefers-reduced-motion` al desplazar la página.

## Flujo

```text
POST /api/auth/register
        |
        v
Empresa advanced + pending=1
        |
        v
Private redirige a /elegir-modo
        |
        v
PUT /api/company/ui-mode (administrador)
        |
        v
pending=0 --> uso con menú/tablero/formularios del modo elegido
        |
        v
ModeSwitcher o pie del menú --> PUT --> nuevo modo, mismos datos
```

## Presentación, permisos y fiscalidad

El modo es una preferencia visual por empresa. No es un permiso ni un régimen fiscal: no concede capacidades, no bloquea rutas, no cambia los permisos del usuario, el régimen de la empresa, NCF/e-CF, ITBIS, inventario ni cálculos. Los controles de acceso y la selección de empresa continúan aplicándose por sus mecanismos existentes.
