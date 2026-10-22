# Instrucciones técnicas para Codex — MT-2 y MT-8 (CUÁDRATE)

Rama de trabajo: `fix/mt2-mt8-tenant` (ya creada desde `feature/cuadrate-simple-advanced`). **No cambies de rama, no hagas push, no hagas merge.**
Propietario que autorizó el alcance: el dueño del proyecto (2026-10-21). Supervisa y aprueba: Claude (solo revisa; no programa).
Referencia: `SEGURIDAD_MULTITENANT_CUADRATE.md` (§3.2 MT-2, §3.8 MT-8, §10).

## Reglas
- Solo se tocan los archivos listados abajo. No toques `client/`, estilos, animaciones ni diseño.
- **Sin migraciones ni cambios de esquema**: no crear índices, columnas ni tablas. No ejecutar nada contra bases reales (`server/devs_erp.db`, `server/backups/`, `server/database.sqlite`): solo pruebas con bases temporales.
- No tomes decisiones fuera de lo descrito. Si algo no está claro o crees que hace falta salirte del alcance, **detente y repórtalo**.
- Mantén el estilo del código circundante (español en mensajes, `HttpError`, `h(...)`, `get/run/all`).

## MT-2 — RNC de empresa único (comparación normalizada), sin cambio de esquema

**Problema:** el registro y la edición de empresa aceptan el RNC de otra empresa; el receptor e-CF (`companyOf`, `server/src/routes/ecf-receiver.js`) resuelve la empresa por RNC.

**Decisiones del arquitecto (default, ajustables por el propietario):**
1. Unicidad por **comparación normalizada**: solo dígitos (usa `normalizeIdentification` de `server/src/dgii.js`; el RNC puede guardarse como `131-00000-2` o `131000002`). Vacío/nulo no cuenta como RNC y se permite repetido.
2. **No** se valida el formato ni el dígito verificador (no cambia el comportamiento actual). Solo se rechaza el duplicado.
3. Se aplica en **ambos** puntos de entrada y se compara contra **todas** las empresas (incluidas cerradas), excluyendo la propia empresa al editar.
4. Aplicación a nivel de aplicación (consulta + `HttpError`), **no** índice único: la creación del índice queda como paso posterior, después de revisar duplicados en un respaldo real.
5. Datos existentes con RNC repetidos: **no se tocan** (no borrar ni modificar filas).

**Cambios:**
- `server/src/routes/auth.js`, ruta `POST /register` (línea ~190, justo antes de crear la empresa; el chequeo debe ocurrir **antes** de la transacción de inserción y después de las validaciones existentes): si `rnc` normalizado no está vacío y existe una empresa cuyo RNC normalizado sea igual → `HttpError(409, 'Ese RNC ya está registrado en otra cuenta. Si es tu empresa, contacta a soporte.')`. Respeta que la ruta ya devuelve 409 para correos repetidos.
- `server/src/routes/catalog.js`, ruta `PUT /company` (línea ~408): si el cuerpo trae `rnc` con valor no vacío y otra empresa (`id <> req.cid`) tiene el mismo RNC normalizado → mismo error 409. Si `rnc` viene vacío o no viene, no cambia nada.
- Para comparar en SQL con formato variable, trae `SELECT id, rnc FROM companies WHERE rnc IS NOT NULL` y compara en JavaScript normalizando (igual que hace `companyOf`). Si prefieres un helper compartido (p. ej. `rncInUse(rnc, exceptCompanyId)` en `server/src/lib.js` o `dgii.js`), está permitido; solo uno.

**Criterios de aceptación MT-2 (todos deben cumplirse):**
1. La prueba `BRECHA: el registro acepta el RNC de una empresa existente` en `server/test/tenant-adversarial.test.js` **deja de ser `todo`** (quita `{ todo: … }` y el prefijo "BRECHA:" del título, ajústala a una prueba normal) y pasa.
2. Pruebas nuevas (en `server/test/tenant-adversarial.test.js` o un archivo nuevo `server/test/company-rnc.test.js`):
   - Registro con RNC existente en formato distinto (`131-99999-9` vs `131999999`) → 409.
   - Registro con RNC nuevo → 201; registro sin RNC dos veces → 201 ambas.
   - `PUT /api/company` de la empresa B con el RNC de A → 409 y el RNC de B no cambia; con su propio RNC (mismo valor) → 200; con vacío → 200.
   - La empresa A queda intacta en todos los casos.
3. No se modifica ninguna fila existente ni se añade esquema.
4. `cd server && npm test` pasa completo (hoy: 125 pruebas, 123 verdes, 2 `todo`, 0 fallos; debe quedar sin `todo` de MT-2 y sin fallos).

## MT-8 — 404 en operaciones con ids ajenos o inexistentes

**Problema:** dos rutas devuelven 200 con un id que no pertenece a la empresa, aunque no escriben nada cruzado:
- `POST /items/:id/initial-stock` (`server/src/routes/catalog.js`, ~línea 314) responde 200 con cuerpo vacío si el ítem no es de la empresa.
- `DELETE /recurring/:id` (`server/src/routes/recurring.js`, ~línea 105) responde `{ok:true}` aunque no exista o sea de otra empresa.

**Cambios:**
- `initial-stock`: antes de registrar el movimiento, verificar `SELECT 1 FROM items WHERE id=? AND company_id=?` con `req.cid`; si no existe → `HttpError(404, 'Ítem no encontrado.')`. No cambies el resto del comportamiento (cantidad ≤ 0 sigue sin registrar movimiento; la respuesta con el ítem sigue igual).
- `DELETE /recurring/:id`: comprobar que existe una fila con `id` y `company_id=req.cid`; si no → `HttpError(404, 'Recurrencia no encontrada.')`; si existe, borrar como hoy.
- Revisa además `PUT /recurring/:id` y `POST /recurring/:id/run`: si ya devuelven 404 correctamente, no los toques. **No cambies otras rutas.** Si encuentras otras rutas que respondan 200 con ids ajenos, **solo repórtalas** (ruta, archivo y línea) sin corregirlas.

**Criterios de aceptación MT-8:**
1. La prueba `BRECHA (menor): initial-stock responde 200 vacío…` **deja de ser `todo`** y pasa (404; A intacta; sin asientos nuevos en B).
2. Prueba nueva: `DELETE /recurring/:id` con id de A desde B → 404 y la recurrencia de A sigue existiendo; con id inexistente → 404; con id propio → 200 y se borra. Además `initial-stock` con ítem propio sigue devolviendo el ítem y creando el movimiento.
3. En `server/test/tenant-adversarial.test.js`, la lista `scopedNoop` (el `DELETE /api/recurring/…` aceptado como 200) debe pasar a la lista normal de casos que exigen 4xx; ajusta el código de esa prueba en consecuencia sin debilitarla.
4. `cd server && npm test` completo en verde, **sin ningún `todo`** de MT-2/MT-8 (y sin otros nuevos).

## Verificación y entrega
1. Ejecuta `cd server && npm test` y `npm --prefix client run build` (no debe cambiar nada del cliente, pero confirma que compila).
2. Haz **un commit por tema** en la rama (`fix(seguridad): MT-2 …`, `fix(seguridad): MT-8 …`) con mensajes en español, terminando con `Co-Authored-By: Codex <noreply@openai.com>`. No toques `client/tsconfig.tsbuildinfo`, `scratch/`, `.agents/`, `auditoria-ux/` ni `server/database.sqlite` (déjalos fuera del commit).
3. Entrega un informe **exacto** con: lista de archivos modificados (con `git diff --stat`), resultado literal de `npm test` (totales), las rutas adicionales con 200 ante ids ajenos que hayas encontrado (solo reportadas), cualquier cosa que no pudiste ejecutar o verificar y por qué. No declares éxito sin haber ejecutado las pruebas.
