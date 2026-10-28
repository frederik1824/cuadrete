# Instrucciones técnicas para Codex — Atajo `cuadrate.cloud/ig` para el enlace de Instagram

Supervisa: Claude. **Estado: pendiente de autorización del propietario.** Facturación electrónica excluida. **No cambies de rama ni ejecutes Git que escriba** (Claude hace las ramas y los commits). Nada va a producción con este documento.

Repositorio y rama de trabajo (cuando el propietario autorice): clon limpio `~/Downloads/Desarrollo/cuadrate-revision`, rama nueva `feat/atajo-instagram-ig` creada por Claude desde `main` (no desde `fix/plan-avanzado-ilimitado`; son cambios independientes).

## Objetivo
El enlace del perfil de Instagram debe verse limpio: **`cuadrate.cloud/ig`**. Al abrirlo, el servidor redirige a la página principal con las UTM de Instagram, para poder medir de dónde llegan las visitas. Hoy la URL con UTM sería `cuadrate.cloud/?utm_source=instagram&utm_medium=social&utm_campaign=…&utm_content=…`, demasiado larga para mostrarla en el perfil.

## Hallazgos de Claude (solo lectura, sobre `main` = `bbe43b4`)
- `server/src/index.js` (~180-192): el frontend compilado se sirve con `express.static` y un comodín `app.get(/^(?!\/api).*/, …)` que devuelve `index.html`. **Sin un manejador explícito, `/ig` cae en ese comodín**: abre la aplicación (la landing cuando no hay sesión) y se pierde la intención.
- `client/src/App.tsx:95-96`: `/` muestra `Landing` solo si no hay sesión; con sesión muestra la aplicación. No hay ninguna ruta `/ig` en el cliente.
- **No existe captura de UTM en ningún lado:** `grep utm_` sobre `server/src` y `client/src` no encuentra nada. El registro (`server/src/routes/auth.js`, `POST /register`) no guarda de dónde llegó la empresa. Esto se trata en la Fase 2.

## FASE 1 — el atajo (alcance de esta autorización)
Archivo: `server/src/index.js` (solo este archivo de producción) y una prueba nueva.

1. Registra, **antes** del bloque que sirve `client/dist` y del comodín, y **fuera** de la condición `if (fs.existsSync(dist))` (debe funcionar también sin frontend compilado, como en las pruebas):
   - `GET /ig` → respuesta **302** con `Location: /?utm_source=instagram&utm_medium=social&utm_campaign=perfil&utm_content=bio`.
   - `GET /ig/:contenido` → igual, pero `utm_content` toma el valor de `:contenido` **solo si** coincide con `^[a-z0-9-]{1,40}$` después de pasarlo a minúsculas. Si no coincide (caracteres raros, vacío, más de 40), usa `bio`. **Nunca reflejes texto arbitrario del usuario** en `Location`. Sirve para distinguir `/ig/historia`, `/ig/reel`, `/ig/carrusel`.
   - La ruta de destino es **fija** (`/`); no aceptes parámetros de redirección ni copies la cadena de consulta de la petición (evita redirecciones abiertas e inyección de parámetros).
   - Cabecera `Cache-Control: no-store` (un 302 no debe quedar en caché del navegador ni de un proxy, para poder cambiar el destino después).
   - Debe responder también a `HEAD` y a `/ig/` con barra final.
2. No cambies el cliente, la landing, `App.tsx`, ni el comodín. No añadas dependencias.
3. **No** pongas UTM con datos personales ni del usuario. Los valores fijos son exactamente: `utm_source=instagram`, `utm_medium=social`, `utm_campaign=perfil`, `utm_content=bio` (o el slug).

### Pruebas (archivo nuevo, p. ej. `server/test/ig-redirect.test.js`, con el estilo de las pruebas existentes)
- `GET /ig` → 302 y `Location` exactamente `/?utm_source=instagram&utm_medium=social&utm_campaign=perfil&utm_content=bio`; `Cache-Control` contiene `no-store`. (No sigas la redirección: comprueba la respuesta cruda.)
- `GET /ig/` igual que `/ig`.
- `GET /ig/historia` → `utm_content=historia`; `GET /ig/HISTORIA` → `historia`; `/ig/reel-2` válido.
- Entradas inválidas → `utm_content=bio` y **ninguna** parte del texto original en `Location`: `/ig/%3Cscript%3E`, `/ig/a%2Fb`, `/ig/` + 41 caracteres, `/ig/..%2Fapi`, `/ig/%0d%0aSet-Cookie:x`.
- Una petición `/ig?foo=bar&utm_source=otro` NO copia `foo` ni cambia `utm_source` en `Location`.
- `HEAD /ig` → 302.
- Regresión: `/api/health` (o la ruta de salud existente) sigue respondiendo y una ruta inexistente bajo `/api/…` sigue dando 404 como antes.

### Verificación
1. `npm --prefix server test` completo y verde, sin saltar pruebas.
2. `git diff --stat`: esperados `server/src/index.js` y el archivo de prueba nuevo. Cualquier otro archivo debe justificarse.
3. Informe con el diff completo, la salida literal de las pruebas y lo no verificado. Claude comprobará con `curl` sobre un servidor aislado y con el comodín del frontend compilado presente.

### Criterios de aceptación
`/ig` y `/ig/:contenido` redirigen con las UTM exactas; entradas hostiles nunca se reflejan; no hay caché; el resto de rutas y del frontend se comporta igual; pruebas verdes; diff acotado.

## FASE 2 — guardar la UTM al registrarse (**NO ejecutar sin autorización aparte**; incluye migración)
Sin esto el atajo solo deja las UTM en la barra de direcciones: nada las guarda, así que **no se puede decir «este registro vino de Instagram»**. Resumen del diseño, para decidir:
- Cliente: al cargar cualquier página pública, si la URL trae `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, guardarlas (con fecha) en `localStorage` bajo una clave propia, **sin pisar** una atribución anterior de menos de 30 días; enviarlas en el cuerpo de `POST /register` (campo `attribution`).
- Servidor: validar (solo esas cuatro claves, `^[a-z0-9._-]{0,60}$`, nada más); guardar en una tabla nueva `signup_attribution (company_id UNIQUE, utm_source, utm_medium, utm_campaign, utm_content, captured_at)` mediante **migración numerada** (la siguiente libre); rechazar o ignorar silenciosamente valores inválidos sin romper el registro.
- Consulta: mostrar la fuente en el detalle de empresa del panel de plataforma (solo superadministrador) y/o incluirla en el reporte de embudo existente (`docs/ANALYTICS_SPEC.md`). Definir con el propietario qué se muestra.
- Privacidad: son datos de campaña, no personales; mencionarlo en la política si el propietario lo pide (no cambiar textos legales sin autorización).
Cuando el propietario autorice la Fase 2, Claude amplía este documento con criterios y pruebas detalladas.

## Despliegue (requiere autorización aparte; **no lo hagas**)
Sigue `docs/DESPLIEGUE_DIA_D.md` (respaldo, etiqueta de reversión, fusión a `main`, Deploy manual). Tras desplegar: `curl -sI https://cuadrate.cloud/ig` debe dar `302` y la `Location` indicada. Solo entonces se cambia el enlace del perfil a `https://cuadrate.cloud/ig`.

## Entrega
`git diff --stat`, diff completo, salida literal de pruebas, lo no verificado. Si tu ejecución se alarga, termina igualmente con el informe completo.
