# Instrucciones técnicas para Codex — PM-D4: telemetría y límite de peticiones configurable (CUÁDRATE)

Rama: `fix/pm-d4-telemetria` (ya creada desde `feature/cuadrate-simple-advanced`). **No cambies de rama, no hagas push ni merge.**
Autorizó el alcance: el propietario del proyecto (2026-10-21: «haz lo más recomendado»). La **facturación electrónica no se toca**. Supervisa y aprueba: Claude (solo revisa; no programa).
Referencias: `RENDIMIENTO_ESCALABILIDAD_CUADRATE.md` (PF-8, O7, O10) y `PLAN_MAESTRO_SEGURIDAD_CUADRATE.md` (PM-D4). Línea base: `cd server && npm test` → **148 pruebas, 148 verdes, 0 `todo`**.

## Objetivo
(1) Poder **medir**: duración por ruta, retraso del bucle de eventos y consultas lentas, sin exponer datos personales. (2) Que el límite de peticiones por IP sea **configurable** para entornos de prueba de carga, **sin cambiar los valores por defecto de producción**.

## Reglas generales
- **Sin cambios de esquema** (nada de tablas ni columnas; las métricas viven **en memoria**). Sin migraciones. No toques el cliente, estilos ni la **facturación electrónica** (`ecf*.js`, `dgii.js`).
- No cambies el comportamiento de ninguna ruta existente ni el de los ayudantes de base de datos (resultados, errores, transacciones): solo se mide.
- **Privacidad:** las métricas no pueden contener parámetros SQL, cuerpos, cabeceras, tokens, correos, ids de empresa/usuario ni la URL cruda; solo **plantillas de ruta** (`/api/sales/:type/:id`) y SQL **normalizado y recortado** (sin valores).
- No ejecutes nada contra bases reales (`server/devs_erp.db`, `server/backups/`, `server/database.sqlite`): solo bases temporales.
- Sin decisiones fuera de lo descrito; si algo es ambiguo, **detente y repórtalo**.
- Si el sandbox bloquea `.git`, **no insistas con los commits** (Claude los hará). Deja fuera de commits `client/tsconfig.tsbuildinfo`, `scratch/`, `.agents/`, `auditoria-ux/`, `server/database.sqlite`, `docs/instrucciones-codex/`.

## Cambios

### 1) Límite de peticiones configurable — `server/src/index.js` (~líneas 72-86)
- `API_LIMIT_PER_MINUTE` (por defecto **2400**) y `AUTH_LIMIT_PER_MINUTE` (por defecto **60**) se leen de variables de entorno con el mismo nombre; **valor no entero, ≤ 0 o ausente → el valor por defecto actual**. No cambies la lógica del limitador ni su clave. Documenta en un comentario que subirlos es solo para entornos de prueba de carga.

### 2) Métricas en memoria — nuevo módulo `server/src/metrics.js`
- **Duración por ruta:** middleware global (montado lo más pronto posible, antes de los routers) que al `finish` de la respuesta registra `método + plantilla de ruta + clase de estado (2xx/3xx/4xx/5xx)` y la duración en ms. La plantilla sale de `req.baseUrl + req.route?.path` (si no hay ruta coincidente, usa `'(sin ruta)'` o `'(estático)'`, **nunca la URL cruda**). Guarda por clave: recuento, suma, máximo y un histograma con cubos fijos (por ejemplo ≤ 5, 10, 25, 50, 100, 250, 500, 1000, 2500, > 2500 ms) para poder calcular p50/p95/p99 aproximados. Limita la cantidad de claves (p. ej. 500) para que la memoria sea acotada.
- **Retraso del bucle de eventos:** `perf_hooks.monitorEventLoopDelay()` con resolución de 10 ms; expón mínimo, media, p50, p99 y máximo en ms (el histograma se puede reiniciar cada vez que se lee `?reset=1`).
- **Consultas lentas:** en `server/src/db.js`, mide el tiempo de los ayudantes `get`, `all` y `run` (y `insert` por cuenta de `run`) con `process.hrtime.bigint()`; si supera `SLOW_QUERY_MS` (env, entero > 0, por defecto **50**), registra en un **anillo de tamaño fijo (p. ej. 100)**: instante, duración, ayudante y el SQL **normalizado** (espacios colapsados, recortado a 160 caracteres, **sin parámetros**). Mantén exactamente las mismas firmas, valores devueltos y excepciones de `get/all/run/insert/tx`. La sobrecarga debe ser mínima (una lectura de reloj por llamada).
- **Otros indicadores** en la respuesta: `uptime`, memoria del proceso (`rss`, `heapUsed`), tamaño del archivo `-wal` de la base (`fs.statSync`, `null` si no existe) y recuentos acumulados de respuestas por clase de estado.

### 3) Endpoint protegido — `GET /api/platform/metrics`
- En `server/src/routes/platform-admin.js` (el router ya está bajo `requirePlatformAdmin`: superadministrador con 2FA verificada). Responde JSON con las métricas anteriores. **No** audites esta lectura y **no** guardes nada en base de datos.
- Registra la ruta en `EXEMPT_ROUTE_REGISTRY` (`server/src/permissions.js`) con su guardia (`requirePlatformAdmin (router)`), como exige `server/test/permissions-registry.test.js`.
- No cambies `platformHealth` ni otras rutas.

## Pruebas (archivo nuevo `server/test/metrics.test.js`, base temporal)
1. **Acceso:** sin sesión → 401; administrador de empresa → 403; superadministrador con 2FA verificada → 200 con la estructura esperada (reutiliza el patrón de `tenant-adversarial.test.js` para crear la sesión del superadministrador).
2. **Plantillas, no URL cruda:** tras llamar `/api/sales/invoice/123` y `/api/contacts/456`, las claves contienen `/api/sales/:type/:id` y `/api/contacts/:id` y **ningún** número ni token; una ruta inexistente aparece como `(sin ruta)`.
3. **Histograma y recuentos:** N llamadas producen recuento N y un p95 coherente; las clases de estado se cuentan bien (incluye un 404 y un 401).
4. **Consultas lentas:** con `SLOW_QUERY_MS` muy bajo (p. ej. 0 o 1 en el entorno de la prueba), una consulta queda registrada con SQL normalizado y recortado, **sin parámetros** (comprueba que un valor identificable pasado como parámetro, p. ej. un correo, **no aparece** en el anillo).
5. **Límites:** `API_LIMIT_PER_MINUTE` y `AUTH_LIMIT_PER_MINUTE` configurados con valores pequeños producen 429 al superarlos; valores inválidos (`'abc'`, `'0'`, `'-5'`, vacío) mantienen 2400 y 60. Si la lectura de las variables ocurre al cargar el módulo, encapsula el cálculo en una función exportada y pruébala directamente.
6. **Sin efectos:** la suite completa (incluidas `tenant-*`, `permissions-registry`, `tenant-sql-guard`) sigue verde; `tenant-sql-guard` no debe detectar sentencias nuevas sin filtro de empresa (el código de `db.js` no añade SQL de negocio).

## Criterios de aceptación (todos deben cumplirse)
1. Los valores por defecto de los límites no cambian (2400/60) y son configurables con las variables indicadas.
2. `GET /api/platform/metrics` solo responde a superadministrador con 2FA y no contiene datos personales ni parámetros SQL.
3. Las claves de ruta usan plantillas; la memoria de las métricas es acotada.
4. Los ayudantes de base de datos mantienen firmas, resultados y excepciones (toda la suite lo confirma). Medición (reporta números exactos; no bloquea): tiempo de 200 creaciones de factura y de 200 `GET /auth/me` antes/después; la sobrecarga no debe superar ~5 %.
5. Suite completa verde (148 previas + las nuevas), **sin `todo`**; sin cambios de esquema, de cliente ni de facturación electrónica.

## Entrega
`cd server && npm test` (todo en verde). Informe **exacto**: archivos (`git diff --stat`), totales literales de `npm test`, mediciones antes/después, decisiones tomadas y lo que no pudiste verificar. No declares éxito sin haber ejecutado las pruebas.
