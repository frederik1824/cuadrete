#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
PREVIOUS="$(git rev-parse HEAD)"
ENV_FILE="${ENV_FILE:-/etc/devs-erp.env}"
rollback() {
  local code=$?
  echo "El despliegue falló; restaurando el commit ${PREVIOUS}." >&2
  echo "AVISO: el código vuelve atrás pero las migraciones de la base NO se revierten. Si la versión anterior no arranca, restaura el respaldo previo al despliegue (docs/RESPALDOS_Y_RESTAURACION.md)." >&2
  git reset --hard "$PREVIOUS" || true
  npm --prefix server ci || true
  npm --prefix client ci || true
  npm --prefix client run build || true
  sudo systemctl restart devs-erp || true
  exit "$code"
}
if [[ -n "$(git status --porcelain)" ]]; then
  echo 'El árbol de trabajo debe estar limpio antes del despliegue.' >&2
  exit 2
fi
# Copia de la base ANTES de actualizar: las migraciones solo avanzan y el rollback de código no las deshace.
if [[ -f "$ENV_FILE" ]]; then
  set -a; . "$ENV_FILE"; set +a
  node --input-type=module -e "const { createBackup } = await import('./server/src/backup.js'); const r = await createBackup({ kind: 'manual' }); console.log('Respaldo previo al despliegue:', r.file);"
else
  echo "No se encontró $ENV_FILE: se omite el respaldo previo (defínelo con ENV_FILE=...)." >&2
fi
trap rollback ERR
git pull --ff-only
npm --prefix server ci
npm --prefix client ci
npm --prefix client run build
sudo systemctl restart devs-erp
for attempt in {1..20}; do
  if curl --fail --silent http://127.0.0.1:4000/api/health | grep -q '"ok":true'; then
    trap - ERR
    echo 'Despliegue y comprobación de salud correctos.'
    exit 0
  fi
  sleep 2
done
echo 'La API no respondió correctamente a /api/health.' >&2
false
