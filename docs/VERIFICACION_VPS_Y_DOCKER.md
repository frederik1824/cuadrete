# Verificación del VPS (solo lectura) y de la imagen con Docker — instrucciones (B-4)

El propietario pidió las instrucciones para que **él** ejecute la medición del VPS y arranque Docker Desktop, sin dar acceso a Claude. Referencias: `RENDIMIENTO_ESCALABILIDAD_CUADRATE.md` (§1), PM-D9, PM-A14.

## 1. Arrancar Docker Desktop para verificar la imagen (en tu Mac)
1. Abre **Docker** desde Aplicaciones (o con `open -a Docker`). Espera a que el icono de la ballena en la barra de menús quede **estable** («Docker Desktop is running»); la primera vez puede pedir aceptar términos y permisos.
2. En una terminal comprueba: `docker info` debe mostrar «Server Version». Si dice «Cannot connect to the Docker daemon», espera un minuto más.
3. **Avísame con un «Docker listo»** y yo ejecuto: `docker build` de la imagen de CUÁDRATE, `docker run --rm <imagen> rclone version` como usuario `node` (verifica PM-C1) y una prueba de arranque con base temporal. No se publica nada ni se usan datos reales.
4. Si prefieres no hacerlo ahora, la verificación de la imagen queda pendiente y la imagen **no debe desplegarse** sin haberla construido antes.

## 2. Medir el VPS sin darme acceso (script de solo lectura)
**Estado:** el script `scripts/vps-baseline.sh` está en cola para Codex (se fusionará tras revisión; ver `docs/instrucciones-codex/OPS-scripts.md`). Cuando esté listo:
1. Cópialo al VPS (`scp scripts/vps-baseline.sh usuario@servidor:/tmp/`) o pégalo en un archivo allí.
2. Ejecútalo **en el servidor** con permisos normales (no necesita `root`; si algún dato requiere permisos, lo marca como «no disponible» y sigue): `sh /tmp/vps-baseline.sh > /tmp/vps-baseline.txt`.
3. **Revisa el archivo antes de enviarlo**: por diseño imprime solo **nombres** de variables de entorno (definida/vacía), nunca valores, y no imprime contraseñas, tokens ni contenido de bases de datos; confirma que no hay nada que no quieras compartir.
4. Pega el contenido aquí. Con eso preparo las conclusiones de PM-D9 y PM-A14.
5. Borra el archivo temporal: `rm /tmp/vps-baseline.txt /tmp/vps-baseline.sh`.

**Qué mide** (todo de lectura, salvo una pequeña escritura temporal para medir el disco): CPU y memoria, `swap`, disco e inodos, carga, servicios y puertos en escucha, contenedores (límites y consumo), tamaño del volumen de datos y de la carpeta de respaldos (sin contenido), tamaño de la base y de su WAL, **latencia de sincronización a disco** (escribe y borra un archivo temporal de pocos MB en un directorio temporal), salud de la aplicación en `localhost`, y qué variables de entorno de la lista de la ficha de producción están **definidas o vacías** (sin sus valores). Incluye una consulta de solo lectura que cuenta si existe la cuenta de demostración.

## 3. Qué no hace
No instala nada, no modifica configuración, no reinicia servicios, no lee secretos y no envía datos a ningún sitio.
