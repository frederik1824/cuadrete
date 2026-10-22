#!/bin/sh
# Lectura del estado del VPS. La única escritura es el archivo temporal de latencia, que se elimina siempre.
set -u

section() { printf '\n=== %s ===\n' "$1"; }
unavailable() { printf 'no disponible\n'; }
has() { command -v "$1" >/dev/null 2>&1; }
run_bounded() {
  command_name=$1; shift
  if ! has "$command_name"; then unavailable; return; fi
  if has timeout; then timeout 10 "$command_name" "$@" 2>/dev/null || unavailable
  else "$command_name" "$@" 2>/dev/null || unavailable; fi
}
docker_cmd() { if has timeout; then timeout 10 docker "$@"; else docker "$@"; fi; }
now_ms() {
  clock_value=$(date +%s%N 2>/dev/null)
  case "$clock_value" in
    *[!0-9]*|'') clock_value=$(date +%s 2>/dev/null); case "$clock_value" in *[!0-9]*|'') return 1 ;; esac; printf '%s' "$((clock_value * 1000))" ;;
    *) clock_length=${#clock_value}; if [ "$clock_length" -gt 9 ]; then clock_seconds=${clock_value%?????????}; clock_fraction=${clock_value#??????????}; printf '%s' "$((clock_seconds * 1000 + clock_fraction / 1000000))"; else printf '%s' "$((clock_value * 1000))"; fi ;;
  esac
}

section 'Sistema'
if has date; then date -u '+Fecha UTC: %Y-%m-%dT%H:%M:%SZ' 2>/dev/null || unavailable; else unavailable; fi
run_bounded uname -a
if [ -r /etc/os-release ]; then
  awk -F= '/^(NAME|VERSION)=/ { gsub(/^"|"$/, "", $2); print $1 ": " $2 }' /etc/os-release 2>/dev/null || unavailable
else unavailable; fi
run_bounded uptime

section 'CPU y carga'
run_bounded nproc
if has lscpu; then lscpu 2>/dev/null | awk -F: '/^(Model name|CPU\(s\)):/ { gsub(/^[ \t]+/, "", $2); print $1 ": " $2 }' || unavailable; else unavailable; fi
if [ -r /proc/loadavg ]; then awk '{print "Promedio de carga (1/5/15 min): " $1 " " $2 " " $3}' /proc/loadavg; else unavailable; fi

section 'Memoria y swap'
run_bounded free -m
run_bounded swapon --show

section 'Disco'
run_bounded df -h
run_bounded df -i
run_bounded lsblk -d -o NAME,SIZE,ROTA,TYPE

section 'Procesos (nombre, %MEM, %CPU)'
if has ps; then
  process_rows=$(ps -eo comm=,%mem=,%cpu= 2>/dev/null | sort -k2,2nr | head -n 10)
  if [ -n "$process_rows" ]; then printf '%s\n' "$process_rows"; else unavailable; fi
else unavailable; fi

section 'Red'
if has ss; then
  ss -tln 2>/dev/null | awk 'NR==1 {print "Local Address:Port"; next} {print $4}' || unavailable
  ss -s 2>/dev/null || unavailable
else unavailable; unavailable; fi

section 'Docker'
app_container=${CUADRATE_CONTAINER:-}
if has docker && docker_cmd info >/dev/null 2>&1; then
  docker_cmd ps --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}' 2>/dev/null || unavailable
  docker_cmd ps -q 2>/dev/null | while IFS= read -r cid; do
    [ -n "$cid" ] || continue
    docker_cmd inspect --format '{{.Name}} memoria={{.HostConfig.Memory}} cpu_quota={{.HostConfig.CpuQuota}} cpu_period={{.HostConfig.CpuPeriod}}' "$cid" 2>/dev/null || unavailable
  done
  docker_cmd stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}' 2>/dev/null || unavailable
  docker_cmd system df 2>/dev/null || unavailable
  if [ -z "$app_container" ]; then
    app_container=$(docker_cmd ps --format '{{.Names}}' 2>/dev/null | awk 'tolower($0) ~ /cuadrate/ {print; exit}')
  fi
else unavailable; fi

section 'Aplicación'
if [ -n "$app_container" ] && has docker && docker_cmd inspect "$app_container" >/dev/null 2>&1; then
  # Solo se emiten los seis valores expresamente autorizados como no secretos.
  for env_name in NODE_ENV APP_URL ALLOWED_ORIGINS TRUST_PROXY REQUIRE_EMAIL_VERIFICATION PLATFORM_ADMIN_EMAILS DB_PATH BACKUP_DIR BACKUP_RCLONE_REMOTE BACKUP_ENCRYPTION_KEY SECRETS_ENCRYPTION_KEY MFA_ENCRYPTION_KEY PLATFORM_SMTP_HOST PLATFORM_SMTP_FROM PLATFORM_ALERT_EMAIL HEARTBEAT_URL AUTO_PURGE ALLOW_DEMO_REGISTER DISABLE_COMPRESSION ECF_TRUSTED_CA_PEM_DIR LEGAL_ENFORCE_FINAL SESSION_RENEW_MINUTES API_LIMIT_PER_MINUTE AUTH_LIMIT_PER_MINUTE RCLONE_CONFIG_GDRIVE_TYPE; do
    case "$env_name" in
      NODE_ENV|TRUST_PROXY|AUTO_PURGE|ALLOW_DEMO_REGISTER|DISABLE_COMPRESSION|REQUIRE_EMAIL_VERIFICATION) safe_value=1 ;;
      *) safe_value=0 ;;
    esac
    # Inspect is reduced immediately; raw environment entries are never displayed.
    docker_cmd inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$app_container" 2>/dev/null | awk -v key="$env_name" -v safe="$safe_value" 'index($0,key "=")==1 { v=substr($0,length(key)+2); if (safe==1) print key ": " (length(v)==0 ? "vacía" : v); else print key ": " (length(v)==0 ? "vacía" : "definida"); found=1 } END {if (!found) print key ": no definida"}'
  done
  app_port=$(docker_cmd exec "$app_container" sh -c 'printf "%s" "${PORT:-4000}"' 2>/dev/null || printf 4000)
  case "$app_port" in *[!0-9]*|'') app_port=4000 ;; esac
  if has curl; then curl -fsS -m 5 "http://127.0.0.1:${app_port}/api/health" 2>/dev/null || unavailable; else unavailable; fi
else
  printf 'Contenedor de aplicación: no disponible\n'
fi

section 'Datos y respaldos (solo metadatos)'
data_dir=${CUADRATE_DATA_DIR:-}
if [ -n "$app_container" ] && has docker && docker_cmd inspect "$app_container" >/dev/null 2>&1; then
  db_path=$(docker_cmd exec "$app_container" sh -c 'printf "%s" "${DB_PATH:-/app/devs_erp.db}"' 2>/dev/null || printf '')
  backup_dir=$(docker_cmd exec "$app_container" sh -c 'printf "%s" "${BACKUP_DIR:-/app/backups}"' 2>/dev/null || printf '')
  docker_cmd exec "$app_container" sh -c 'for f do [ -f "$f" ] && ls -ln "$f"; done' sh "$db_path" "$db_path-wal" 2>/dev/null || unavailable
  docker_cmd exec "$app_container" sh -c 'd=$1; set -- "$d"/devs_erp-*.db*; [ -e "$1" ] || { echo "Respaldos: 0"; exit 0; }; echo "Cantidad de respaldos: $#"; du -sh "$d" 2>/dev/null || :; ls -lt "$@" 2>/dev/null | head -n 1' sh "$backup_dir" 2>/dev/null || unavailable
elif [ -n "$data_dir" ] && [ -d "$data_dir" ]; then
  for f in "$data_dir"/devs_erp.db "$data_dir"/devs_erp.db-wal; do [ -f "$f" ] && ls -ln "$f" || :; done
  set -- "$data_dir"/devs_erp-*.db*
  if [ -e "$1" ]; then printf 'Cantidad de respaldos: %s\n' "$#"; du -sh "$data_dir" 2>/dev/null || unavailable; ls -lt "$@" 2>/dev/null | head -n 1; else printf 'Respaldos: 0\n'; fi
else unavailable; fi
if [ -n "$app_container" ] && has docker && docker_cmd inspect "$app_container" >/dev/null 2>&1; then
  section 'Cuenta de demostración (solo lectura)'
  docker_cmd exec "$app_container" sh -c 'if command -v sqlite3 >/dev/null 2>&1 && [ -r "${DB_PATH:-/app/devs_erp.db}" ]; then sqlite3 -readonly "${DB_PATH:-/app/devs_erp.db}" "SELECT COUNT(*) FROM users WHERE lower(email)='"'"'demo@devs.do'"'"'; else echo "no disponible"; fi' 2>/dev/null || unavailable
elif [ -n "$data_dir" ] && has sqlite3 && [ -r "$data_dir/devs_erp.db" ]; then
  section 'Cuenta de demostración (solo lectura)'
  sqlite3 -readonly "$data_dir/devs_erp.db" "SELECT COUNT(*) FROM users WHERE lower(email)='demo@devs.do'" 2>/dev/null || unavailable
else section 'Cuenta de demostración (solo lectura)'; unavailable; fi

section 'Latencia de sincronización a disco'
tmpdir_path=
cleanup() { [ -z "$tmpdir_path" ] || rm -rf "$tmpdir_path"; }
trap cleanup EXIT HUP INT TERM
if ! has mktemp || ! has dd || ! has date; then unavailable
else
  if [ -n "${CUADRATE_DATA_DIR:-}" ] && [ -d "$CUADRATE_DATA_DIR" ] && [ -w "$CUADRATE_DATA_DIR" ]; then
    tmpdir_path=$(mktemp -d "$CUADRATE_DATA_DIR/vps-baseline.XXXXXX" 2>/dev/null) || tmpdir_path=
  fi
  if [ -z "$tmpdir_path" ] && [ -d /var/tmp ] && [ -w /var/tmp ]; then
    tmpdir_path=$(mktemp -d "/var/tmp/vps-baseline.XXXXXX" 2>/dev/null) || tmpdir_path=
  fi
  if [ -z "$tmpdir_path" ]; then
    tmpdir_path=$(mktemp -d "${TMPDIR:-/tmp}/vps-baseline.XXXXXX" 2>/dev/null) || tmpdir_path=
  fi
  if [ -z "$tmpdir_path" ]; then unavailable
  else
    printf 'Directorio de prueba: %s\n' "$tmpdir_path"
    if has df; then df -P "$tmpdir_path" 2>/dev/null | awk 'NR==2 {print "Sistema de ficheros (df -P): " $0; found=1} END {if (!found) print "Sistema de ficheros (df -P): no disponible"}'; else unavailable; fi
    if has df; then
      filesystem_type=$(df -T "$tmpdir_path" 2>/dev/null | awk 'NR==2 {print $2}')
      if [ -n "$filesystem_type" ]; then
        df -T "$tmpdir_path" 2>/dev/null | awk 'NR==2 {print "Tipo de sistema de ficheros (df -T): " $0}'
        case "$filesystem_type" in
          *[Tt][Mm][Pp][Ff][Ss]*|*[Rr][Aa][Mm][Ff][Ss]*) printf 'ATENCIÓN: el directorio de prueba está en memoria; la medición NO representa el disco\n' ;;
        esac
      else printf 'Tipo de sistema de ficheros (df -T): no disponible\n'; fi
    else printf 'Tipo de sistema de ficheros (df -T): no disponible\n'; fi
    if start_ms=$(now_ms) && dd if=/dev/zero of="$tmpdir_path/sync-test" bs=4k count=2048 oflag=dsync >/dev/null 2>&1; then
      end_ms=$(now_ms)
      case "$start_ms:$end_ms" in *[!0-9:]*|:*) unavailable ;; *) elapsed=$((end_ms - start_ms)); printf 'Tiempo total: %s ms para 2048 escrituras sincronizadas (promedio aproximado %s ms/escritura)\n' "$elapsed" "$((elapsed / 2048))" ;; esac
    else printf 'no disponible (dd sin soporte de oflag=dsync)\n'; fi
  fi
fi
