#!/bin/bash
# Arranca el sistema oficial cargando las variables privadas de la plataforma (clave 2FA, superadministrador).
cd "$(dirname "$0")/.." || exit 1
set -a
[ -f server/.platform.env ] && . server/.platform.env
set +a
exec npm start
