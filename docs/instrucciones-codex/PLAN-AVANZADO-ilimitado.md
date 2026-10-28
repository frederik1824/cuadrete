# Instrucciones técnicas para Codex — Plan Avanzado: usuarios ilimitados y facturas sin límite por cantidad

Supervisa: Claude. **Estado: pendiente de autorización del propietario** (toca datos de planes: hay una migración). Facturación electrónica excluida. **No cambies de rama ni ejecutes Git que escriba** salvo que la rama autorizada lo indique en el encargo. Nada va a producción con este documento.

## Decisión del propietario (2026-10-26)
El plan **Avanzado** es: **usuarios ilimitados**, **facturas sin límite por cantidad** y **RD$12,000,000 de monto facturado acumulado** (ese tope **se mantiene**). La app mostraba «40 usuarios» y «Según tope RD$» en facturas; está desactualizada. Los demás planes no cambian:

| Plan | Facturas acum. | Monto acum. | Usuarios | USD/mes |
|---|---|---|---|---|
| Gratis | 100 | RD$500,000 | 2 | 0 |
| Básico | 1,000 | RD$3,000,000 | 5 | 25 |
| Profesional | 2,000 | RD$7,000,000 | 15 | 100 |
| **Avanzado** | **sin límite (NULL)** | RD$12,000,000 | **sin límite (NULL)** | 300 |
| Personalizado | NULL | NULL | NULL | NULL |

En todo el código, **`NULL` significa «sin límite»** (`subscription.js` ya lo trata así: `max_invoices != null`, `max_users != null`; `Plan.tsx` muestra «Usuarios ilimitados» / «Facturas y tickets ilimitados»). No inventes otro marcador.

## Causa (hallada por Claude, solo lectura)
1. `server/src/db.js:654` siembra `advanced: 40`. 
2. **Trampa:** `server/src/db.js:576` y `:657` ejecutan en **cada arranque** `UPDATE plans SET max_users=CASE code … WHEN 'advanced' THEN 40 … END WHERE max_users IS NULL AND code<>'custom'`. Si solo cambias la siembra y pones `NULL`, **el siguiente arranque vuelve a escribir 40**. Hay que quitar `advanced` de esos dos `CASE`.
3. Bases ya creadas (incluida producción) tienen `advanced.max_users = 40`: la siembra no las toca; hace falta una **migración**.
4. `max_invoices` de Avanzado ya se siembra `NULL` (`db.js:~650`), pero una base antigua podría tener un valor; la migración lo normaliza.
5. `client/src/pages/Landing.tsx:1952` rotula `NULL` de facturas como «Según tope RD$» y `:1960` rotula `NULL` de usuarios como «Según plan». Para Avanzado deben decir «Sin límite por cantidad» e «Ilimitados».

## Cambios
**Servidor (`server/src/db.js`)**
1. En la siembra (`~654`) quita `advanced` del mapa de `max_users` (queda `NULL` por el `?? null`).
2. En las dos sentencias `UPDATE plans SET max_users=CASE …` (`:576`, `:657`) elimina `WHEN 'advanced' THEN 40`. Así un `NULL` de Avanzado deja de rellenarse a 40. Conserva el resto.
3. **Nueva migración numerada** siguiendo el sistema existente (en los logs aparecen «Migración 1…6 … aplicada»; localiza dónde se declaran y añade la 7 con un nombre claro, p. ej. `plan-advanced-unlimited`). Debe ser **idempotente y solo tocar el plan `advanced`**:
   - `UPDATE plans SET max_users = NULL WHERE code='advanced' AND max_users = 40;` (solo si vale 40: si el superadministrador ya puso otro valor a propósito desde el panel, **no lo pises**; reporta si encuentras otro valor).
   - `UPDATE plans SET max_invoices = NULL WHERE code='advanced' AND max_invoices IS NOT NULL;`
   - **No toques `max_amount`, `price_usd`, otros planes ni suscripciones.**
   - Registra en el log de arranque cuántas filas cambió (como hacen las otras migraciones).
4. No cambies `subscription.js`, `platform-admin.js` ni la API: ya soportan `NULL`. Solo confirma por lectura que: (a) `assertSeat`/cupo de usuarios (`subscription.js:~103`) no bloquea con `max_users NULL`; (b) `invoiceExceeded`/`invoiceWarning` (`:27-30`) no se activan con `max_invoices NULL`; (c) el tope de monto sigue evaluándose; (d) `platform-admin.js:~496-512` (orden progresivo de topes) acepta `NULL` en Avanzado entre Profesional (15) y Personalizado (`NULL`). Si alguno fallara, repórtalo y corrige lo mínimo.

**Cliente**
5. `client/src/pages/Landing.tsx` (~1950-1962, tarjetas de planes): para el plan con `code === 'advanced'`, facturas `NULL` → **«Sin límite por cantidad»** y usuarios `NULL` → **«Ilimitados»**. Para `custom` conserva los rótulos actuales (o el más sensato que ya exista); no cambies el formato de los números de los demás planes. Los textos deben aparecer también donde se usen datos de `/api/plans` en la página de precios.
6. Revisa por lectura que `Plan.tsx` (`:451, 466, 553-561, 629`), `Settings.tsx:872-876` (`maxUsers`) y `PlatformPanel.tsx:~534` ya muestran «Ilimitados» / «Sin límite» con `NULL`. Si encuentras algún texto fijo «40», cámbialo; si no, no toques esos archivos.

**Documentación**
7. `docs/CRECIMIENTO_SPEC.md:34`: «Avanzado 40» → «Avanzado sin tope (ilimitado)». Busca otras menciones de «40 usuarios» fuera de `server/src` y `client/src` (excluye `node_modules`, `dist`, `docs/instrucciones-*`); lista las que encuentres, corrige solo las que hablen del plan.

## Pruebas (añade a `server/test/subscription.test.js`, o a un archivo nuevo si es más limpio)
- Base nueva: `advanced` queda con `max_users NULL` y `max_invoices NULL`; Gratis/Básico/Profesional intactos (2/5/15 y 100/1,000/2,000).
- Migración sobre una base con `advanced.max_users = 40` y `max_invoices = 5000`: ambos pasan a `NULL`; `max_amount` sigue en 12,000,000.
- **Persistencia:** reiniciar/volver a ejecutar las migraciones y el `UPDATE` de arranque **no** devuelve 40 a Avanzado; si el superadministrador fija `max_users = 7` (vía `PATCH` del panel), tras reiniciar sigue en 7 y la migración no lo pisa.
- Comportamiento: una empresa en Avanzado puede tener más de 40 usuarios activos/invitados y emitir más facturas que el antiguo tope sin error `user_limit` ni estado «excedido»; **sí** se bloquea o avisa al superar RD$12,000,000 (monto acumulado), igual que hoy.
- `GET /api/plans` (público) devuelve `max_users: null` y `max_invoices: null` para Avanzado.
- La prueba existente de `subscription.test.js:38` (`advanced`, `max_invoices: null`) debe seguir verde.

## Verificación
1. `npm --prefix server test` completo y verde (sin saltar pruebas existentes); `cd client && npm run build` limpio (restaura `client/tsconfig.tsbuildinfo` con `git show HEAD:client/tsconfig.tsbuildinfo > client/tsconfig.tsbuildinfo` si cambia; la advertencia `@supports` es preexistente).
2. `git diff --stat`: esperados `server/src/db.js`, `client/src/pages/Landing.tsx`, `docs/CRECIMIENTO_SPEC.md` y las pruebas. Cualquier otro archivo debe justificarse.
3. Copia la **salida literal** de la migración sobre una base de prueba con 40/valor antiguo y sobre una base nueva.
4. No hagas capturas (tu sandbox no ve localhost): **Claude** verifica la página de precios y «Mi plan» con Playwright sobre una copia aislada.

## Criterios de aceptación
- Avanzado: `max_users NULL`, `max_invoices NULL`, `max_amount 12,000,000`, `price_usd 300`, en base nueva y migrada.
- Un reinicio no devuelve 40; un valor puesto a mano en el panel se respeta.
- La página de precios y «Mi plan» muestran «Ilimitados» y «Sin límite por cantidad» para Avanzado y el monto de RD$12,000,000.
- Los otros planes y el plan Personalizado no cambian.
- Pruebas y build verdes; diff acotado.

## Despliegue (requiere autorización aparte; **no lo hagas**)
Antes de producción: respaldo de la base, aplicar con el arranque normal (la migración corre sola), verificar `SELECT code, max_invoices, max_amount, max_users FROM plans` y que ninguna empresa en Avanzado quede bloqueada o avisada por usuarios/facturas. Claude prepara la guía cuando el propietario autorice.

## Entrega
`git diff --stat`, diff completo, salida literal de pruebas, build y migración, cualquier valor inesperado hallado en `plans`, y lo no verificado. Si tu ejecución se alarga, termina igualmente con el informe completo.
