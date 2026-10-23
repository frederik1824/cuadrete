# Despliegue: notificaciones descartables y factura devuelta

Estado: preparado el 2026-10-22. **No se ejecuta nada sin la autorización explícita del propietario.** Rama de revisión en GitHub: `release/notificaciones-devuelta-y-temas` (10 commits sobre `main` = `2491966`; sustituye a `release/notificaciones-y-devuelta`, que solo tenía los 2 primeros). Verificado en el clon de GitHub: suite 235/235, build del cliente limpio, pruebas unitarias del cliente 4/4; el tema predeterminado se comparó con el build original (auditoría de estilos calculados y 34 capturas A/B sin diferencias).

## Qué cambia en producción
- **Esquema 4 → 6** (dos migraciones seguidas en el mismo arranque): la 5 crea una tabla (`user_notification_dismissals`) y la 6 añade la columna `companies.ui_skin` con valor `default`. Solo agregan; no tocan datos existentes. Al arrancar se crea sola una copia previa `premigracion-v4-a-v6-<fecha>.db` en `/data/backups`.
- **Temas visuales (nuevo en este despliegue):** selector «Estilo visual» en el menú de cada usuario y, para el administrador, «Estilo visual de la empresa» en Configuración → Modo de la interfaz. **Todas las empresas quedan en el estilo actual** hasta que un administrador elija FLOX; nadie ve cambios por sí solo.
- **Notificaciones:** botón para eliminar cada una y «Limpiar todas»; cada notificación abre su objeto (producto, factura de venta o de compra, numeración).
- **Facturas:** una factura totalmente devuelta se ve «Devuelta» en todas las pantallas y en el PDF; filtro nuevo «Devueltas»; «Cobradas» ya no las incluye.
- No cambia: facturación electrónica, claves, variables de entorno, respaldos externos.

## Dónde se ejecuta cada cosa
- **Consola web del VPS** (la que ya usas; el indicador de terminal empieza por `root@`): comandos marcados «VPS».
- **Navegador** (app, GitHub, Dokploy, Backblaze): pasos marcados «Navegador».
- No hay comandos para tu Mac en este despliegue. Si quieres además una copia local del respaldo, dímelo y te guío aparte; no es necesaria porque el respaldo cifrado ya sale a Backblaze.

## 1. Condiciones previas
| # | Condición | Quién |
|---|---|---|
| 1 | Rama `release/notificaciones-y-devuelta` revisada en GitHub | Propietario |
| 2 | Despliegue automático de Dokploy sigue **apagado** | Propietario |
| 3 | Ventana tranquila y el propietario disponible ~30 minutos | Propietario |
| 4 | Variables de Dokploy sin cambios (no se tocan en este despliegue) | Propietario |

## 2. Respaldo previo (justo antes)
1. **Navegador:** inicia sesión en la app como superadministrador → Respaldos → «Crear respaldo». Debe mostrar **«externo: correcto»**. Anota el nombre del archivo que aparece.
2. **Navegador:** en Backblaze B2, bucket de respaldos, carpeta `respaldos/`: comprueba que aparece ese archivo `.enc` con la hora de ahora.
3. **Navegador (recomendado):** en el panel del proveedor del VPS, crea una **instantánea** del servidor y ponle nombre con la fecha. Bórrala a los 7 días si todo va bien.
4. **VPS:** anota la imagen actual (queda como referencia de vuelta):

```bash
docker service inspect cuadrate-cuadrateerp-xhmo8q --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}'
```

Escribe en un papel o nota: la imagen que sale, el commit actual de `main` (`2491966`) y el nombre del respaldo. Si falta alguno de los pasos 1 o 2, **no sigas**.

## 3. Etiqueta de retorno
Se crea **una etiqueta en GitHub sobre el código que corre hoy**, antes de fusionar:
- Nombre: `estable-pre-notificaciones`, apuntando a `2491966` (el `main` actual).
- La crea Claude desde el clon cuando des la orden («crea la etiqueta»); no se hace antes.
- Etiquetas anteriores que siguen vigentes: `estable-plan-maestro-fb9b37e`, `estable-pre-plan-maestro`.

## 4. Despliegue (solo después de tu orden, en este orden)
1. **Navegador:** GitHub → fusionar la rama a `main` (o te lo hace Claude con tu orden). Esto **no despliega**.
2. **Navegador:** Dokploy → aplicación de CUÁDRATE → **Deploy** (manual). Observa los registros de compilación.
3. Espera a que el servicio quede `healthy`.
4. **Navegador:** en los registros del contenedor deben aparecer `Migración 5 (notification-dismissals) aplicada`, `Migración 6 (company-ui-skin) aplicada` y `Devs_ERP API escuchando`.

## 5. Comprobaciones inmediatas (≤ 15 minutos)
| Comprobación | Esperado |
|---|---|
| `https://app.cuadrate.cloud/api/health` en el navegador | respuesta con `"ok":true` y `"db":"ok"` |
| Inicio de sesión del superadministrador con 2FA | Entra |
| Salud del sistema | `schema_version` = 6 |
| Estilo visual: menú del usuario → «Estilo visual» | Muestra Empresa / CUÁDRATE / FLOX; sin elegir nada la app se ve igual que antes |
| Configuración → Modo de la interfaz (administrador) | Aparece «Estilo visual de la empresa»; si lo cambias a FLOX en una empresa de PRUEBA, se ve al recargar; vuelve a «CUÁDRATE» al terminar |
| Inicio de sesión de un usuario de empresa | Entra y ve sus datos |
| Campana de notificaciones | Se ven las notificaciones; la X elimina una y desaparece al recargar; «Limpiar todas» las quita |
| Una notificación de producto sin existencias | «Ver producto» abre ese producto |
| Una notificación de factura vencida | Abre esa factura |
| Una factura con devolución completa | Se ve «Devuelta» en la lista, el detalle, la ficha del cliente y el PDF |
| Filtro «Devueltas» en facturas | Las muestra; «Cobradas» ya no |
| Respaldos → «Crear respaldo» | **«externo: correcto»** |

Copia previa de la migración (VPS, solo lectura):

```bash
docker exec $(docker ps -q --filter name=cuadrate-cuadrateerp) sh -c 'ls -l /data/backups/premigracion-v4-a-v6-*'
```

Debe listar un archivo con la hora del arranque.

## 6. Criterio de reversión (volver atrás si ocurre cualquiera)
- El contenedor no queda `healthy` en 10 minutos o se reinicia en bucle.
- `/api/health` distinto de 200 más de 5 minutos.
- Alguien no puede iniciar sesión, o faltan datos / hay errores en facturas, pagos o inventario.
- El respaldo externo deja de quedar «externo: correcto» y no se resuelve en 30 minutos.

**Cómo revertir:** en Dokploy, apuntar la aplicación a la etiqueta `estable-pre-notificaciones` y pulsar **Deploy**. No hace falta restaurar la base: la tabla y la columna nuevas solo agregan y el código anterior las ignora. Solo si hubiera datos dañados, restaurar el respaldo previo o `premigracion-v4-a-v6-…` (decisión tuya, con confirmación).

## 7. Después
- Anotar fecha y resultado en `docs/bitacora-respaldos/`.
- Borrar la instantánea del VPS a los 7 días si todo va bien.
- Pendientes ya conocidos y no relacionados con este despliegue: verificar la copia de `BACKUP_ENCRYPTION_KEY` en tu gestor, cerrar el puerto 3000 de Dokploy, crear al segundo superadministrador, acceso SSH con llave.
