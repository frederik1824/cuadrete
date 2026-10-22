# Purga del historial de git (B-5) — resultado y cómo adoptar el repositorio limpio

Decisión del propietario (2026-10-21): purgar el historial **si no hay peligro**. Referencias: `AUDITORIA_GENERAL_CUADRATE.md` (B-1), PM-A11.

## Qué se encontró
En todo el historial (todas las ramas y etiquetas) hay **un solo archivo sensible**: `server/devs_erp.db.bak-20261014-1048`, añadido en el primer commit (`aa7a051`). Contiene 1 empresa y 1 cuenta administradora de demostración (`demo@devs.do`, con su hash de contraseña). **No hay remoto** configurado: el archivo nunca salió de esta máquina.

## Qué se hizo (sin tocar el repositorio original)
La purga se hizo en un **clon aparte**: `Devs_ERP_limpio/` (carpeta hermana de `Devs_ERP/`), con `git filter-branch` (incluido en git; `git filter-repo` no está instalado) sobre **todas las ramas y etiquetas**.
- Verificado: **0** commits y **0** objetos con ese archivo en cualquier referencia; las **28 ramas** y **6 etiquetas** se conservan; **279** commits en `feature/cuadrate-simple-advanced`; el árbol de **cada rama** es idéntico al original salvo ese archivo; `git fsck` sin problemas; la suite del servidor pasa **150 de 150**.
- **El repositorio original `Devs_ERP/` no se modificó.**
- Efectos: **todos los commits cambian de identificador** (los números de commit citados en los informes y planes ya no coinciden con el clon limpio); el clon **no contiene** los archivos sin versionar ni ignorados (`.agents/`, `.claude/`, `scratch/`, `auditoria-ux/`, `.worktrees/`, `server/database.sqlite`, `server/devs_erp.db*`, `server/backups/`, `node_modules/`).

## Por qué no sustituí el original yo
Mover o renombrar la carpeta del proyecto rompe los worktrees registrados (`.worktrees/*` guardan rutas absolutas) y deja fuera tus bases locales ignoradas por git. Es un paso que conviene que hagas tú con calma.

## Cómo adoptar el repositorio limpio (cuando quieras)
1. **Cierra** esta sesión y cualquier proceso que use `Devs_ERP/`.
2. Renombra el original: `mv Devs_ERP Devs_ERP_original_con_historial` (**no lo borres** hasta estar seguro; contiene tus bases locales y archivos no versionados).
3. Renombra el limpio: `mv Devs_ERP_limpio Devs_ERP`.
4. Copia desde el original lo que no se versiona y necesites: `server/devs_erp.db*`, `server/backups/`, `.claude/`, `.agents/`, `scratch/` y, si los usas, los archivos `.env` locales. Reinstala dependencias (`npm run install:all`).
5. Recrea los worktrees que sigas usando (`git worktree add`); los de ramas ya fusionadas puedes dejarlos.
6. **Antes de publicar en cualquier remoto**, publica solo desde el repositorio limpio.
7. Tras comprobar todo, conserva el original **cifrado y fuera de línea** unos meses o elimínalo de forma segura: contiene la base con la cuenta de demostración.

## Rotación de la cuenta de demostración (`demo@devs.do`)
- Solo existía en bases **locales de desarrollo**. En **producción** probablemente no existe (no hay despliegue con clientes reales según la documentación). Verifícalo: en el contenedor de producción, `SELECT COUNT(*) FROM users WHERE email='demo@devs.do';` debe dar `0`; si da `1`, desactiva la cuenta o cambia su contraseña de inmediato.
- No hay evidencia de que esa contraseña se haya usado fuera de desarrollo, pero **trátala como comprometida** si se compartió alguna vez.
