# CUÁDRATE Modos — Restauración

Ningún cambio de modos está fusionado en `feature/cuadrate-branding`, ni en `feature/cuadrate-simple-advanced`, ni en `main`. Todo vive en la rama `fix/modos-codex` (worktree `.worktrees/modos`).

## Puntos de restauración
| Qué | Dónde |
|---|---|
| Etiqueta `PRE-CUADRATE-MODOS` | Git, commit `53a1e03` (branding completo, antes de los modos) |
| Instantánea de cambios ajenos sin confirmar | `refs/backup/pre-modos-wip` (cambios de otro proceso en `Pos.tsx`, `styles.css`, `Layout.tsx`) |
| Copias en disco | `../_backups_modos/` junto al proyecto: `wip-sin-confirmar.patch`, `Pos.tsx.wip`, `devs_erp.db` (copia de la base oficial) |
| Rama intacta | `feature/cuadrate-branding` (sin modos) |

## Para descartar los modos (sin comandos destructivos)
1. No hace falta tocar nada en `feature/cuadrate-branding`/`main`: no contienen los modos.
2. Para retirar el worktree: `git worktree remove .worktrees/modos` (si tiene cambios, Git lo impedirá) y, si se quiere borrar la rama, `git branch -d fix/modos-codex` (Git exige que esté fusionada; use `-D` solo con autorización expresa).
3. La rama `feature/cuadrate-simple-advanced` del repositorio principal apunta a `53a1e03` y puede borrarse con `git branch -d` (no tiene commits propios).

## Si algún día se fusiona y hay que revertir
- `git revert -m 1 <commit de fusión>` (crea un commit nuevo; no reescribe historia). Las columnas `companies.ui_mode` y `ui_mode_pending` pueden quedar en la base: son inofensivas (valor por defecto `advanced`, nadie las lee sin el código de los modos).
- Base de datos: el cambio es solo aditivo (2 columnas); no se necesita restaurar datos. Respaldo disponible en `_backups_modos/devs_erp.db`.

## Servidor oficial (:4000)
No se reinició ni se construyó con los modos. Sigue ejecutando la compilación de `feature/cuadrate-branding`.
