# CUÁDRATE — Restauración del estado anterior

Todo el trabajo de identidad está en la rama `feature/cuadrate-branding`. No se ha hecho merge ni despliegue.

## Puntos de restauración creados (antes de tocar nada)

| Qué | Dónde | Contenido |
|---|---|---|
| Etiqueta `PRE-CUADRATE-BRANDING` | Git (commit `e11e06a`) | Estado confirmado de la rama `audit/ui-antigravity` antes del rebranding |
| Instantánea de cambios sin confirmar | `refs/backup/pre-cuadrate-wip` | Cambios ajenos que había en `client/src/pages/Pos.tsx` (no son de este trabajo) |
| Copias en disco | `../_backups_cuadrate/` (junto a la carpeta del proyecto) | `wip-sin-confirmar.patch`, `Pos.tsx.wip`, `untracked-agents-scratch.tgz` (`.agents/`, `scratch/`, `skills-lock.json`) |
| Respaldo de base de datos | `server/devs_erp.db.bak-20261016-1713-pre-pos` | Base oficial antes del último reinicio (anterior al rebranding; el rebranding no toca la base) |

## Volver al estado anterior (sin comandos destructivos)

1. Ver el estado: `git status` y `git log --oneline -3`.
2. Volver a la rama original conservando lo que haya sin confirmar: `git checkout audit/ui-antigravity` (si Git avisa de conflictos con archivos modificados, guarda primero con `git stash push -m "antes de volver"`).
3. La rama original no contiene ningún cambio de CUÁDRATE: es el estado previo exacto. Verifica que `client/src/components/Brand.tsx` y `client/public/brand/cuadrate/` no existen en esa rama (`git ls-tree PRE-CUADRATE-BRANDING client/src/components/Brand.tsx` no devuelve nada).
4. Para inspeccionar el estado antiguo sin cambiar de rama: `git worktree add ../Devs_ERP_pre PRE-CUADRATE-BRANDING`.
5. Para recuperar los cambios ajenos de `Pos.tsx` si se perdieran: `git stash apply refs/backup/pre-cuadrate-wip` o copiar `../_backups_cuadrate/Pos.tsx.wip`.
6. Para deshacer solo el rebranding dentro de la rama: `git revert <commits de feature/cuadrate-branding>` (crea commits nuevos; no reescribe historia).

El servidor oficial (puerto 4000) sirve el cliente compilado de `client/dist`; mientras no se reconstruya y reinicie con esta rama, sigue mostrando la identidad anterior.
