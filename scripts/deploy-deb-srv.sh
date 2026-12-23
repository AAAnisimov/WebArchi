#!/usr/bin/env bash
# Deploy WebArchi from the deb-srv transfer bundle.
# Usage: ./deploy.sh [options]
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

EXTERNAL_DB=""
LOCAL_DB=""
INIT_ENV=0
CHECK_ONLY=0
FORCE_LOAD=0
SKIP_CHECKSUMS=0
SKIP_PORTS=0
ALLOW_SELF_REGISTRATION=0

usage() {
  cat <<'USAGE'
Развёртывание WebArchi на deb-srv.

Опции:
  --external-db       использовать внешний PostgreSQL (docker-compose.external-db.yml)
  --local-db          использовать встроенный PostgreSQL
  --init-env          создать .env из .env.example и выйти (заполните секреты вручную)
  --load-images       принудительно загрузить webarchi-images.tar (иначе только при отсутствии образов)
  --check             выполнить проверки и показать план, не запускать контейнеры
  --skip-checksums    не проверять SHA256SUMS
  --skip-port-check   не проверять занятость хостовых портов
  --allow-self-registration  разрешить APP_ALLOW_SELF_REGISTRATION=true (не рекомендуется)
  -h, --help          показать эту справку

Если не указан --external-db / --local-db, режим определяется по .env:
COMPOSE_FILE с external-db или SPRING_DATASOURCE_URL, отличный от встроенного db.
USAGE
}

log()  { printf '\033[1;34m[deploy]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[deploy]\033[0m %s\n' "$*" >&2; }
fail() { printf '\033[1;31m[deploy]\033[0m %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --external-db) EXTERNAL_DB=1 ;;
    --local-db) LOCAL_DB=1 ;;
    --init-env) INIT_ENV=1 ;;
    --load-images) FORCE_LOAD=1 ;;
    --check) CHECK_ONLY=1 ;;
    --skip-checksums) SKIP_CHECKSUMS=1 ;;
    --skip-port-check) SKIP_PORTS=1 ;;
    --allow-self-registration) ALLOW_SELF_REGISTRATION=1 ;;
    -h|--help) usage; exit 0 ;;
    *) fail "Неизвестная опция: $1 (используйте --help)" ;;
  esac
  shift
done
if [ -n "$EXTERNAL_DB" ] && [ -n "$LOCAL_DB" ]; then
  fail "Нельзя одновременно указывать --external-db и --local-db"
fi

command -v docker >/dev/null 2>&1 || fail "Docker не установлен"
docker compose version >/dev/null 2>&1 || fail "Плагин docker compose не установлен"
sha256sum --version >/dev/null 2>&1 || fail "Не найдена утилита sha256sum"

if [ "$INIT_ENV" = "1" ]; then
  if [ -f .env ]; then
    fail ".env уже существует — не перезаписываю"
  fi
  [ -f .env.example ] || fail "Нет .env.example"
  cp .env.example .env
  chmod 600 .env
  log "Создан .env из .env.example (chmod 600)."
  log "Заполните JWT_SECRET, параметры PostgreSQL; при внешней БД добавьте COMPOSE_FILE."
  exit 0
fi

REQUIRED_FILES=(docker-compose.yml Caddyfile deploy.env .env .env.example)
for file in "${REQUIRED_FILES[@]}"; do
  [ -f "$file" ] || fail "Нет обязательного файла $file (запускайте скрипт из каталога deployment/)"
done

env_value() {
  local key="$1"
  local value
  value="$(grep -E "^[[:space:]]*${key}=" .env | tail -n 1 | cut -d= -f2- || true)"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  if [[ "$value" == \"*\" && "$value" == *\" ]]; then value="${value:1:${#value}-2}"; fi
  if [[ "$value" == \'*\' && "$value" == *\' ]]; then value="${value:1:${#value}-2}"; fi
  printf '%s' "$value"
}

DOMAIN="$(grep -E '^[[:space:]]*APP_DOMAIN=' deploy.env | tail -n 1 | cut -d= -f2- | tr -d '[:space:]"'"'"'' || true)"
[ -n "$DOMAIN" ] || fail "В deploy.env не задан APP_DOMAIN (например, APP_DOMAIN=aanisimov.ru)"

JWT_SECRET="$(env_value JWT_SECRET)"
if [ "${#JWT_SECRET}" -lt 32 ]; then
  fail "JWT_SECRET в .env должен быть не короче 32 символов (сгенерируйте: openssl rand -hex 32)"
fi
if [[ "$JWT_SECRET" == change-me* || "$JWT_SECRET" == *"example"* ]]; then
  fail "JWT_SECRET похож на пример; задайте случайный секрет"
fi

if grep -Eq '^[[:space:]]*APP_ALLOW_SELF_REGISTRATION=(true|1|yes)$' .env; then
  if [ "$ALLOW_SELF_REGISTRATION" = "1" ]; then
    warn "Самостоятельная регистрация включена (--allow-self-registration). Не используйте это в интернете."
  else
    fail "APP_ALLOW_SELF_REGISTRATION=true запрещён для production (используйте --allow-self-registration только осознанно)"
  fi
fi
warn "Проверьте, что .env не доступен другим пользователям (рекомендуется chmod 600 .env)."
chmod 600 .env 2>/dev/null || true

if [ -z "$EXTERNAL_DB" ] && [ -z "$LOCAL_DB" ]; then
  if grep -Eq '^[[:space:]]*COMPOSE_FILE=.*external-db' .env; then
    EXTERNAL_DB=1
  else
    DS_URL="$(env_value SPRING_DATASOURCE_URL)"
    if [ -n "$DS_URL" ] && [[ "$DS_URL" != *"@db:"* && "$DS_URL" != *"//db:"* && "$DS_URL" != *"//db/"* ]]; then
      EXTERNAL_DB=1
    fi
  fi
fi
if [ -n "$EXTERNAL_DB" ]; then
  MODE="external"
  COMPOSE_FILE_VALUE="docker-compose.yml:docker-compose.external-db.yml"
  log "Режим БД: внешний PostgreSQL"
else
  MODE="local"
  COMPOSE_FILE_VALUE="docker-compose.yml"
  log "Режим БД: встроенный PostgreSQL"
fi

if [ "$SKIP_CHECKSUMS" != "1" ]; then
  [ -f SHA256SUMS ] || fail "Нет SHA256SUMS (используйте --skip-checksums, если файлы изменялись)"
  log "Проверка SHA256SUMS..."
  sha256sum -c SHA256SUMS || fail "Контрольные суммы не совпали"
fi

ADMIN_PORT="$(env_value APP_ADMIN_PORT)"; ADMIN_PORT="${ADMIN_PORT:-8081}"
ADMIN_BIND_IP="$(env_value APP_ADMIN_BIND_IP)"; ADMIN_BIND_IP="${ADMIN_BIND_IP:-127.0.0.1}"

if [ "$SKIP_PORTS" != "1" ]; then
  own_running=0
  if docker ps --format '{{.Names}}' | grep -Eq '^webarchi-(app|caddy)$'; then
    own_running=1
  fi
  if [ "$own_running" = "1" ]; then
    log "Контейнеры WebArchi уже запущены — проверка занятости портов пропущена (обновление)."
  else
    CADDY_HTTP="$(env_value CADDY_HTTP_PORT)"; CADDY_HTTP="${CADDY_HTTP:-8080}"
    CADDY_HTTPS="$(env_value CADDY_HTTPS_PORT)"; CADDY_HTTPS="${CADDY_HTTPS:-8443}"
    for port in "$CADDY_HTTP" "$CADDY_HTTPS" "$ADMIN_PORT"; do
      if command -v ss >/dev/null 2>&1; then
        if ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]${port}$"; then
          fail "Хостовый порт ${port} уже занят. Освободите его или задайте другие порты в .env (--skip-port-check для пропуска)."
        fi
      fi
    done
  fi
fi

if [ "$CHECK_ONLY" = "1" ]; then
  log "Проверки пройдены. План: режим=$MODE, COMPOSE_FILE=$COMPOSE_FILE_VALUE, домен=$DOMAIN"
  log "Запуск: env COMPOSE_FILE=\"$COMPOSE_FILE_VALUE\" docker compose up -d --no-build --remove-orphans"
  exit 0
fi

if [ "$FORCE_LOAD" = "1" ] || ! docker image inspect webarchi-app:latest >/dev/null 2>&1 || ! docker image inspect caddy:2-alpine >/dev/null 2>&1; then
  [ -f webarchi-images.tar ] || fail "Нет webarchi-images.tar"
  log "Загрузка Docker-образов из webarchi-images.tar..."
  docker load -i webarchi-images.tar
else
  log "Образы webarchi-app:latest и caddy:2-alpine уже загружены (используйте --load-images для перезагрузки)."
fi

log "Запуск контейнеров (без сборки)..."
COMPOSE_FILE="$COMPOSE_FILE_VALUE" docker compose up -d --no-build --remove-orphans

log "Ожидание готовности приложения..."
healthy=0
for _ in $(seq 1 60); do
  status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' webarchi-app 2>/dev/null || true)"
  if [ "$status" = "healthy" ]; then healthy=1; break; fi
  if [ "$status" = "exited" ] || [ "$status" = "dead" ]; then break; fi
  sleep 2
done
if [ "$healthy" != "1" ]; then
  warn "webarchi-app не перешёл в healthy. Последние логи:"
  app_logs="$(docker logs --tail 200 webarchi-app 2>&1 || true)"
  printf '%s\n' "$app_logs" | tail -80
  if printf '%s\n' "$app_logs" | grep -q 'pg_hba.conf'; then
    DB_URL="$(env_value SPRING_DATASOURCE_URL)"
    DB_NAME="$(printf '%s' "$DB_URL" | sed -E 's#^jdbc:postgresql://[^/]+/([^?]+).*#\1#')"
    DB_NAME="${DB_NAME:-pgdb}"
    DB_USER="$(env_value SPRING_DATASOURCE_USERNAME)"; DB_USER="${DB_USER:-archiusr}"
    warn "PostgreSQL отверг подключение из Docker-сети по pg_hba.conf."
    warn "На сервере PostgreSQL добавьте строку (пример для Docker-сетей 172.16.0.0/12):"
    warn "  host ${DB_NAME} ${DB_USER} 172.16.0.0/12 scram-sha-256"
    warn "и перечитайте конфигурацию: SELECT pg_reload_conf(); (или sudo systemctl reload postgresql)."
  fi
  fail "Не удалось дождаться health приложения (проверьте подключение к БД и .env)"
fi
log "webarchi-app: healthy"

caddy_status="$(docker inspect -f '{{.State.Status}}' webarchi-caddy 2>/dev/null || true)"
if [ "$caddy_status" != "running" ]; then
  warn "webarchi-caddy не запущен (status=$caddy_status). Логи:"
  docker logs --tail 80 webarchi-caddy 2>&1 || true
  fail "Caddy не запущен"
fi
log "webarchi-caddy: running"

# Короткая проверка публичного HTTPS (сертификат может выпускаться не мгновенно).
if command -v curl >/dev/null 2>&1; then
  if curl -fsS --max-time 10 "https://${DOMAIN}/actuator/health" >/dev/null 2>&1; then
    log "HTTPS https://${DOMAIN}: сертификат и приложение доступны"
  else
    warn "HTTPS https://${DOMAIN} пока не подтверждён (сертификат может выпускаться/проверяться)."
    warn "Проверьте: docker logs -f webarchi-caddy"
  fi
fi

printf '\n'
log "Развёртывание завершено."
log "Приложение: https://${DOMAIN}"
if [ "$ADMIN_BIND_IP" = "127.0.0.1" ] || [ "$ADMIN_BIND_IP" = "localhost" ]; then
  log "Admin-порт: 127.0.0.1:${ADMIN_PORT} (наружу не публикуется)."
  log "SSH-туннель для админки: ssh -L ${ADMIN_PORT}:127.0.0.1:${ADMIN_PORT} user@deb-srv"
else
  ADMIN_HOST="$ADMIN_BIND_IP"
  if [ "$ADMIN_BIND_IP" = "0.0.0.0" ]; then ADMIN_HOST="<IP-сервера>"; fi
  log "Админка в локальной сети: http://${ADMIN_HOST}:${ADMIN_PORT}/admin"
  warn "Admin-порт ${ADMIN_PORT} доступен в локальной сети; не пробрасывайте его на маршрутизаторе в интернет."
fi
log "Логи: docker logs -f webarchi-caddy"
