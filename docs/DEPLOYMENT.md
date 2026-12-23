# Развёртывание и эксплуатация WebArchi

Руководство описывает развёртывание WebArchi в Docker Compose, подключение внешнего PostgreSQL,
настройку reverse proxy/TLS, горизонтальное масштабирование, обновление, резервное копирование и
базовую диагностику. Примеры используют заполнители `<host>`, `<db>`, `<user>`, `<password>` —
замените их на значения вашего окружения.

## 1. Что входит в поставку

```
backend/                       Spring Boot 3.4 (Java 21), REST + WebSocket, Flyway, JdbcTemplate
frontend/                      React 18 + TypeScript + Vite, SVG-редактор диаграмм
Dockerfile                     многостадийная сборка: frontend → backend → JRE-образ
docker-compose.yml             приложение + встроенный PostgreSQL 16
docker-compose.external-db.yml оверлей для внешнего PostgreSQL
docker-compose.scale.yml       второй экземпляр приложения на общей БД
.env.example                   пример переменных окружения
scripts/                       e2e-сценарии (REST/WebSocket и проверка масштабирования)
docs/                          документация
```

Требования:

- Docker 24+ с плагином `docker compose`;
- PostgreSQL 16+ (встроенный сервис использует `postgres:16-alpine`; внешний PostgreSQL 17 также
  поддерживается и проверялся);
- для production — домен и reverse proxy с TLS (nginx/Caddy и т.п.);
- 2 ГБ RAM и 1 ГБ диска для небольшой инсталляции; для больших моделей и изображений — больше.

Приложение слушает HTTP на порту `8080` внутри контейнера. Наружу публикуется только reverse
proxy; база данных не должна быть доступна из интернета.

## 2. Быстрый старт (встроенный PostgreSQL)

```bash
git clone <repo-url> webarchi
cd webarchi
cp .env.example .env
# Отредактируйте .env:
#   JWT_SECRET=$(openssl rand -hex 32)   (обязательно, минимум 32 символа)
#   POSTGRES_PASSWORD=<свой пароль>
#   APP_ADMIN_BIND_IP=127.0.0.1          (по умолчанию loopback/SSH-туннель; для LAN укажите LAN-IP сервера, например 192.168.1.111)
#   APP_ADMIN_PORT=8081                  (отдельный admin-порт)
#   APP_ALLOW_SELF_REGISTRATION=false    (по умолчанию уже false)
#   домен для HTTPS задаётся в deploy.env (APP_DOMAIN=aanisimov.ru)
docker compose up -d --build
# На первом запуске откройте admin-порт:
#   по умолчанию (127.0.0.1) — через SSH-туннель: ssh -L 8081:127.0.0.1:8081 user@server
#   при APP_ADMIN_BIND_IP=192.168.1.111 — из локальной сети: http://192.168.1.111:8081/admin
# и создайте суперпользователя в форме первичной настройки.

# Публичный HTTPS: Caddy автоматически получит/продлит Let's Encrypt-сертификат
# для APP_DOMAIN. Внутри контейнера Caddy слушает 80/443, а на хосте опубликован
# на CADDY_HTTP_PORT=8080 и CADDY_HTTPS_PORT=8443 (чтобы не занимать 80/443 хоста,
# где могут работать панели управления). На маршрутизаторе:
#   внешний TCP 80  -> <IP сервера>:8080
#   внешний TCP 443 -> <IP сервера>:8443
#   (желательно) внешний UDP 443 -> <IP сервера>:8443
```

Проверка:

```bash
docker compose ps
docker compose logs -f app
docker compose exec app wget -qO- http://127.0.0.1:8080/actuator/health
```

Откройте `https://aanisimov.ru` (или локально `http://127.0.0.1:8080`, который Caddy
перенаправит на HTTPS). Первый суперпользователь создаётся на admin-порту (см. выше), а
дальнейшие пользователи — в админке. Данные встроенной БД хранятся в Docker-томе
`webarchi-pgdata`.

Остановка:

```bash
docker compose down          # данные в томе сохраняются
docker compose down -v       # удалить контейнеры и данные PostgreSQL
```

## 3. Подключение внешнего PostgreSQL

1. Создайте базу, роль и схему (например, `webarchi`). Пользователь должен иметь право
   подключаться к БД и создавать таблицы в схеме — Flyway применяет миграции при старте:

```sql
CREATE ROLE webarchi LOGIN PASSWORD '<password>';
CREATE DATABASE webarchi OWNER webarchi;
\c webarchi
CREATE SCHEMA IF NOT EXISTS webarchi AUTHORIZATION webarchi;
```

2. Укажите параметры в `.env`:

```dotenv
SPRING_DATASOURCE_URL=jdbc:postgresql://<host>:5432/<db>?currentSchema=webarchi
SPRING_DATASOURCE_USERNAME=webarchi
SPRING_DATASOURCE_PASSWORD=<password>
JWT_SECRET=<минимум 32 случайных символа>
```

3. Запустите приложение с оверлеем, отключающим встроенный `db`:

```bash
docker compose -f docker-compose.yml -f docker-compose.external-db.yml up -d --build
```

Альтернатива: добавьте в `.env` строку

```dotenv
COMPOSE_FILE=docker-compose.yml:docker-compose.external-db.yml
```

после чего обычный `docker compose up -d` будет использовать внешнюю БД. Путь к БД и схему
можно изменить в `SPRING_DATASOURCE_URL`; миграции Flyway работают в схеме, указанной в
`currentSchema`.

### Перенос образа на сервер в локальной сети

Для сервера без доступа к Docker Hub (например, `deb-srv`) можно собрать образ и перенести
его файлом:

```bash
# на машине сборки (из корня репозитория)
docker compose build app
docker pull caddy:2-alpine
mkdir -p deployment
docker save webarchi-app:latest caddy:2-alpine -o deployment/webarchi-images.tar
cp docker-compose.yml docker-compose.external-db.yml docker-compose.scale.yml \
   Caddyfile deploy.env .env.example deployment/
cp scripts/deploy-deb-srv.sh deployment/deploy.sh
chmod +x deployment/deploy.sh
# каталог deployment/ исключён из git; приложите туда README и SHA256SUMS
```

На целевом сервере:

```bash
./deploy.sh --external-db
# при встроенной БД: ./deploy.sh --local-db
```

Скрипт проверяет `.env` (JWT, запрет самостоятельной регистрации, режим БД), контрольные
суммы, занятость портов, загружает образы, запускает compose, ждёт `healthy` приложения и
проверяет публичный HTTPS. Перед скриптом при необходимости создайте `.env`:

```bash
cp .env.example .env
chmod 600 .env
# заполните JWT_SECRET, параметры БД; при внешней БД укажите COMPOSE_FILE
./deploy.sh --external-db
```

Если БД встроенная, не используйте overlay `docker-compose.external-db.yml`; для внешней БД
на `deb-srv` укажите в `.env` `COMPOSE_FILE=docker-compose.yml:docker-compose.external-db.yml`
и параметры подключения к PostgreSQL. Домен для HTTPS меняется в `deploy.env`; секреты
(`JWT_SECRET`, пароли БД) в `deploy.env` не хранятся. На сервере с панелями управления,
занимающими 80/443, Caddy опубликован на хостовых портах 8080/8443: внешний 80 → 8080,
внешний 443 → 8443.

## 4. Переменные окружения

Файл `.env` не должен попадать в git (он уже исключён `.gitignore`). Основные переменные:

| Переменная | По умолчанию | Назначение |
|---|---|---|
| `APP_DOMAIN` | `aanisimov.ru` | Домен для автоматического HTTPS в Caddy; задаётся в `deploy.env` (env_file сервиса caddy), а не в `.env` |
| `CADDY_HTTP_PORT` | `8080` | Хостовый HTTP-порт Caddy (внутри контейнера Caddy слушает 80); маршрутизатор пробрасывает внешний 80 сюда |
| `CADDY_HTTPS_PORT` | `8443` | Хостовый HTTPS-порт Caddy (внутри контейнера Caddy слушает 443); маршрутизатор пробрасывает внешний 443 сюда |
| `APP_ADMIN_BIND_IP` | `127.0.0.1` | IP хоста для admin-порта: `127.0.0.1` — только SSH-туннель, LAN-IP сервера (например `192.168.1.111`) — доступ из локальной сети; не пробрасывайте порт наружу |
| `APP_ADMIN_PORT` | `8081` | Отдельный порт админки |
| `APP2_PORT` | `8082` | Порт второго экземпляра (оверлей `scale`) |
| `POSTGRES_DB` | `webarchi` | Имя БД встроенного PostgreSQL |
| `POSTGRES_USER` | `webarchi` | Пользователь встроенного PostgreSQL |
| `POSTGRES_PASSWORD` | `webarchi` | Пароль встроенного PostgreSQL; обязательно смените |
| `SPRING_DATASOURCE_URL` | `jdbc:postgresql://db:5432/webarchi` | JDBC URL; для внешней БД содержит `?currentSchema=...` |
| `SPRING_DATASOURCE_USERNAME` | `webarchi` | Пользователь БД |
| `SPRING_DATASOURCE_PASSWORD` | `webarchi` | Пароль БД |
| `JWT_SECRET` | обязателен | Ключ подписи JWT; случайная строка не короче 32 символов (например `openssl rand -hex 32`); приложения/compose не стартуют без него |
| `JWT_EXPIRY_HOURS` | `24` | Срок жизни JWT, часы |
| `APP_ALLOW_SELF_REGISTRATION` | `false` | Самостоятельная регистрация; в production должна оставаться `false`, пользователи создаются в админке |
| `APP_ADMIN_USERNAME` | — | Необязательный bootstrap-администратор (для автоматических развёртываний); обычно первого суперпользователя создают через форму на admin-порту |
| `APP_ADMIN_PASSWORD` | — | Пароль bootstrap-администратора (не выводится в лог); не короче 8 символов, рекомендуется 16+ |
| `APP_ADMIN_DISPLAY_NAME` | `Администратор` | Отображаемое имя bootstrap-администратора |
| `APP_CLUSTER_ENABLED` | `false` | Синхронизация нескольких экземпляров через PostgreSQL `LISTEN/NOTIFY` |
| `LOGIN_MAX_FAILURES` | `10` | Неудачных попыток входа до блокировки |
| `LOGIN_WINDOW_MINUTES` | `5` | Окно подсчёта попыток входа |
| `OPS_RETENTION_ENABLED` | `true` | Автоочистка журнала `model_ops` |
| `OPS_MAX_AGE_DAYS` | `180` | Максимальный возраст записей `model_ops` |
| `OPS_MAX_OPS_PER_PROJECT` | `2000` | Максимум записей `model_ops` на проект |
| `DB_POOL_SIZE` | `10` | Размер пула HikariCP (читается приложением) |
| `PORT` | `8080` | Внутренний порт приложения (задаётся в compose) |
| `COMPOSE_FILE` | — | Необязательно: список compose-файлов через `:` |

## 5. HTTPS, reverse proxy и WebSocket

### Встроенный Caddy и Let's Encrypt

В `docker-compose.yml` уже включён сервис **Caddy** (`webarchi-caddy`), который:

- автоматически получает и продлевает сертификат **Let's Encrypt** для `APP_DOMAIN`,
  который берётся из `deploy.env` (env_file сервиса `caddy`);
- внутри контейнера слушает `80`/`443` (нужно для ACME), опубликован на хосте на
  `CADDY_HTTP_PORT=8080` и `CADDY_HTTPS_PORT=8443` (включая HTTP/3 UDP 8443),
  перенаправляет HTTP на HTTPS и проксирует запросы на `app:8080` (включая WebSocket);
- хранит сертификаты и ACME-аккаунт в Docker-томах `caddy-data` и `caddy-config`, поэтому
  продление происходит автоматически при перезапусках;
- не проксирует admin-порт `8081`.

Условия успешного выпуска сертификата:

1. DNS A-запись домена `APP_DOMAIN` указывает на публичный IP целевого сервера.
2. На маршрутизаторе внешние **TCP 80 и TCP 443** (и желательно UDP 443) проброшены на
   **хостовые порты 8080 и 8443** этого сервера: `80 -> <IP>:8080`, `443 -> <IP>:8443`.
   Панели управления на самом сервере могут продолжать занимать 80/443 — Caddy их не трогает.
3. Хостовые порты `8080` и `8443` не заняты другим сервисом; внутренний порт приложения
   8080 не публикуется на хост и доступен только из Docker-сети Caddy.

Проверка:

```bash
dig +short aanisimov.ru
ss -ltnp | grep -E ':(80|443)\b' || true
# проверьте, что внутренний health приложения доступен внутри сети
docker compose exec app wget -qO- http://127.0.0.1:8080/actuator/health
docker logs -f webarchi-caddy
# ожидаем "certificate obtained successfully"
curl -I https://aanisimov.ru
```

При ошибке `Timeout during connect`/`challenge failed` проверьте DNS и проброс портов: Caddy
будет повторять попытки автоматически. Для отладки можно временно использовать staging-ACME,
но для production нужен обычный Let's Encrypt. Наружу должны быть опубликованы только
хостовые 80/443 (фактически 8080/8443), а admin-порт `8081` — только на `127.0.0.1`.

Если используется внешний reverse proxy (nginx и т.п.) вместо Caddy, сервис `caddy` можно
не запускать (`docker compose up -d app db`) и настроить TLS на этом proxy. При этом нужно
опубликовать приложение на loopback, например добавить в compose для `app`
`ports: ["127.0.0.1:8080:8080"]`, чтобы nginx мог проксировать на `127.0.0.1:8080`.
Пример для nginx:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

upstream webarchi_backend {
    # Для нескольких экземпляров:
    # ip_hash;
    server 127.0.0.1:8080;
    # server 127.0.0.1:8082;
}

server {
    listen 443 ssl http2;
    server_name archi.example.com;

    ssl_certificate     /etc/letsencrypt/live/archi.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/archi.example.com/privkey.pem;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    client_max_body_size 25m; # импорт .archimate/zip с изображениями

    location /ws/ {
        proxy_pass http://webarchi_backend;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
    }

    location / {
        proxy_pass http://webarchi_backend;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Важно:

- WebSocket-аутентификация передаёт JWT в query-параметре URL. **Не логируйте query string**
  на reverse proxy (в стандартном `$request_uri` токен попадёт в лог); используйте формат
  access-log только с `$uri` или маскируйте параметры.
- Заголовки `Upgrade` и `Connection` обязательны для `/ws/`.
- Увеличьте `client_max_body_size` с учётом импорта моделей с изображениями (в приложении
  импорт zip ограничен 12 МБ; запас 20–25 МБ удобен).
- `index.html` отдаётся с `Cache-Control: no-cache, no-store, must-revalidate`, а
  ассеты Vite имеют хешированные имена — после деплоя пользователю достаточно обновить
  страницу, данные не кэшируются.

### Admin-порт

Админка (`/admin` и `/api/admin/**`) работает на отдельном HTTP-порту `APP_ADMIN_PORT`
(по умолчанию `8081`), который:

- **не публикуется наружу**: в `docker-compose.yml` он проброшен как
  `127.0.0.1:${APP_ADMIN_PORT:-8081}:${APP_ADMIN_PORT:-8081}`;
- не должен проксироваться через публичный reverse proxy;
- на внутреннем порту приложения `8080` (не опубликован на хост; доступен только через
  Docker-сеть Caddy) пути `/admin`, `/api/admin/**` и `/api/auth/setup` возвращают `404`;
- для доступа по SSH-туннелю оставьте `APP_ADMIN_BIND_IP=127.0.0.1`:

```bash
ssh -L 8081:127.0.0.1:8081 user@server
# http://127.0.0.1:8081/admin
```

- для доступа из локальной сети задайте в `.env`:

```dotenv
APP_ADMIN_BIND_IP=192.168.1.111
APP_ADMIN_PORT=8081
```

  После перезапуска (`docker compose up -d --no-build --force-recreate app`) админка откроется
  из LAN по `http://192.168.1.111:8081/admin`. Не пробрасывайте порт `8081` на маршрутизаторе
  в интернет; при необходимости ограничьте его фаерволом на LAN и используйте сильный пароль
  администратора. Если IP сервера другой — замените `192.168.1.111`; `0.0.0.0` откроет порт
  на всех интерфейсах (менее предпочтительно).

При пустой БД форма на `/admin` создаёт первого суперпользователя (регистрация с полными
правами). На уже работающей установке администратором остаётся назначенный пользователь;
первичная форма не показывается. Если несколько экземпляров приложения работают на одной
БД, admin-порт нужен только на одном из них (или используйте SSH-туннель к нужному
контейнеру/хосту).

## 6. Несколько экземпляров приложения

Для горизонтального масштабирования:

```bash
docker compose -f docker-compose.yml -f docker-compose.scale.yml up -d --build
```

- поднимаются `app` (8080) и `app2` (8082), оба с `APP_CLUSTER_ENABLED=true`;
- экземпляры работают с одной БД и синхронизируют комнаты, presence, батчи, импорт модели,
  переименование/удаление проекта через PostgreSQL `LISTEN/NOTIFY`;
- REST-запросы можно распределять между экземплярами, но **WebSocket-сессии привязаны к
  экземпляру**, поэтому reverse proxy должен использовать sticky sessions (например,
  `ip_hash` или cookie) либо направлять клиента на один узел;
- крупные батчи (> ~8 КБ) передаются между экземплярами как сигнал `reload`, после чего
  остальные экземпляры перечитывают модель из БД — это штатное поведение;
- для внешней БД и масштабирования:

```bash
docker compose -f docker-compose.yml -f docker-compose.external-db.yml -f docker-compose.scale.yml up -d --build
```

## 7. Миграции и обновление

Flyway применяет миграции автоматически при старте приложения. В репозитории миграции
`V1`–`V9`; актуальная схема включает нормализованные таблицы модели (`project_*`), журнал
операций `model_ops`, аудит `audit_log`, per-user состояние редактора `user_editor_state`,
публичные токены встраивания `project_embed_tokens` и административные признаки
пользователей (`is_admin`, `disabled`). Миграция `V9` на существующей установке назначает
самого раннего пользователя администратором, если администратора ещё нет. Для новой
установки первый суперпользователь создаётся через форму первичной настройки на
admin-порту (`/admin`) — при условии, что таблица пользователей пуста. Альтернативно можно
задать `APP_ADMIN_USERNAME` / `APP_ADMIN_PASSWORD` для автоматического bootstrap.
Миграции выполняются в транзакции и не требуют ручного запуска.

Порядок обновления:

1. Сделайте резервную копию БД (см. раздел 8).
2. Получите новую версию кода/образа.
3. Для локальной сборки:

```bash
docker compose build --pull
docker compose up -d
```

   Для внешней БД/масштабирования используйте те же `-f`-оверлеи, что и при запуске.
4. Проверьте `docker compose ps`, `docker compose logs -f app` и
   `docker compose exec app wget -qO- http://127.0.0.1:8080/actuator/health`.
5. Убедитесь, что миграции применились (в логах Flyway: `Successfully applied ...`).

Не редактируйте уже применённые файлы миграций: Flyway проверяет контрольные суммы. Для
отката используйте резервную копию БД и предыдущий образ.

## 8. Резервное копирование и восстановление

Резервируется вся база: пользователи, проекты, участники, модель, история операций, аудит и
пользовательские состояния редактора.

Для встроенной БД:

```bash
# остановите запись на время дампа либо делайте дамп в согласованном режиме
docker compose exec -T db pg_dump -U webarchi -d webarchi -Fc > webarchi-$(date +%F).dump
```

Для внешней БД:

```bash
pg_dump -h <host> -p 5432 -U <user> -d <db> -Fc -f webarchi-$(date +%F).dump
```

Восстановление (в пустую БД; приложение на время восстановления остановите):

```bash
docker compose stop app
# встроенная БД:
docker compose exec -T db dropdb -U webarchi --if-exists webarchi
docker compose exec -T db createdb -U webarchi webarchi
docker compose exec -T db pg_restore -U webarchi -d webarchi < webarchi-YYYY-MM-DD.dump
docker compose start app
```

Для внешней БД используйте `dropdb`/`createdb`/`pg_restore` с параметрами подключения.
Проверьте восстановление на тестовой копии перед production-обновлением.

## 8.1. Встраивание в Confluence

Read-only фрейм доступен по адресу `/embed/{token}` и использует публичный API
`GET /api/embed/{token}` (без пользовательской сессии). Токен создаёт/пересоздаёт/отзывает
владелец проекта в окне **«Встроить»** редактора; токен хранится в таблице
`project_embed_tokens` и не входит в пользовательские JWT.

- Встраивание работает в iframe: приложение не выставляет запрещающий `X-Frame-Options`;
  если перед ним стоит дополнительный proxy/WAF, не блокируйте кадры с вашего Confluence-домена.
- Reverse proxy должен пропускать `/embed/` и `/api/embed/` без Basic-аутентификации; сама
  ссылка уже является секретом доступа.
- При отзыве/пересоздании токена старые ссылки перестают работать (HTTP 404 на API и странице).
- Публичный API отдаёт только имя проекта и снимок модели, без списка пользователей и данных
  их учётных записей.
- В резервную копию БД входят и `project_embed_tokens`; после восстановления старые ссылки
  продолжат работать. При необходимости отзовите их в редакторе.

### Если приложение не стартует: pg_hba.conf и Docker-сеть

Если в логах `webarchi-app` есть:

```text
в pg_hba.conf нет записи для компьютера "172.21.0.2", пользователя "archiusr", базы "pgdb"
```

значит, PostgreSQL не разрешает подключение из Docker-сети приложения. На сервере PostgreSQL
добавьте в `pg_hba.conf` правило для нужного пользователя/БД и Docker-сетей `172.16.0.0/12`:

```text
host    pgdb    archiusr    172.16.0.0/12    scram-sha-256
```

и перечитайте конфигурацию (`sudo systemctl reload postgresql` или `SELECT pg_reload_conf();`).
После этого повторите запуск. Это правило не ослабляет парольную проверку (`scram-sha-256`),
но разрешает подключение из контейнеров на этом сервере.

## 9. Безопасность

Подробный аудит, находки и остаточные риски — в [SECURITY.md](SECURITY.md).

- Обязательно задайте случайный `JWT_SECRET` (≥ 32 символов); он обязателен, небезопасного
  fallback-значения больше нет. Смените пароли БД и администратора.
- Самостоятельная регистрация отключена (`APP_ALLOW_SELF_REGISTRATION=false`); пользователи
  создаются в админке на отдельном admin-порту. Не включайте флаг регистрации в production.
- Admin-порт (`APP_ADMIN_PORT`, по умолчанию `8081`) не публикуйте в интернет и не
  проксируйте через публичный reverse proxy; для LAN задайте `APP_ADMIN_BIND_IP` как LAN-IP
  сервера, а не `0.0.0.0`, и не пробрасывайте его на маршрутизаторе.
- Для новой установки первого суперпользователя создайте через форму на admin-порту; при
  необходимости автоматизации можно задать `APP_ADMIN_USERNAME` / `APP_ADMIN_PASSWORD`.
  После первого входа смените пароль при необходимости.
- Не коммитьте `.env`; ограничьте права на файл (`chmod 600 .env`).
- Публикуйте только HTTPS через Caddy (внешние 80/443 → хостовые 8080/8443); PostgreSQL
  и admin-порт держите во внутренней сети, не открывайте порты 5432/8081 наружу. Caddy уже
  отправляет HSTS.
- Не логируйте query string WebSocket (там передаётся JWT).
- Ограничьте доступ к Docker-сокету и хосту; делайте резервные копии перед обновлениями.
- Встроенные ограничения: rate limiting входа (10 ошибок / 5 минут, на экземпляр),
  JWT-аутентификация, отзыв токенов при смене пароля/отключении пользователя, роли
  `OWNER/EDITOR/VIEWER`, системный администратор с управлением пользователями, аудит действий
  владельца и администратора.
- В Docker-образе приложение работает от непривилегированного пользователя `webarchi`.
- Используйте отдельного пользователя PostgreSQL с минимально необходимыми правами на схему
  приложения.

## 10. Диагностика

| Симптом | Что проверить |
|---|---|
| Контейнер `app` перезапускается | `docker compose logs app`; доступность БД, корректность `SPRING_DATASOURCE_*`, `JWT_SECRET`, применение миграций |
| `/actuator/health` не `UP` | Логи приложения; подключение к БД; свободное место; для внешней БД — сеть/фаервол и права схемы |
| 502/ошибка WebSocket через proxy | Заголовки `Upgrade`/`Connection`, путь `/ws/`, таймауты, sticky sessions для нескольких экземпляров; для Caddy — проверить `docker logs webarchi-caddy` и доступность `app:8080` |
| Caddy: `challenge failed` / `Timeout during connect` | DNS A-запись должна указывать на публичный IP сервера, а TCP 80/443 — быть проброшены на сервер и не заняты другим веб-сервером |
| 413 при импорте модели | Увеличьте `client_max_body_size` на reverse proxy |
| 401/403 | Истёк JWT, пользователь не участник проекта, недостаточно прав роли |
| 429 при входе | Сработал rate limiter; подождите окно `LOGIN_WINDOW_MINUTES` |
| Нет доступа к «Администрированию» / нет администратора | Проверьте `is_admin` у пользователя; для существующей БД должна была примениться V9 (назначает самого раннего пользователя), для новой — задайте `APP_ADMIN_USERNAME` и `APP_ADMIN_PASSWORD` и перезапустите app |
| Форма регистрации отсутствует | Это ожидаемо: регистрация отключена; создайте пользователя в админке |
| После деплоя видна старая версия интерфейса | Обновите страницу; проверьте, что контейнер пересоздан, а reverse proxy не кэширует `index.html` |
| Растёт размер БД | Проверьте `model_ops`, `audit_log`, `project_images`; настройте `OPS_MAX_AGE_DAYS`/`OPS_MAX_OPS_PER_PROJECT`, при необходимости очистите историю через владельца проекта |

## 11. Локальная разработка и проверки

```bash
# фронтенд с Vite (проксирует /api и /ws на localhost:8080)
cd frontend
npm install
npm run dev

# сборка фронтенда
npm run build

# бэкенд-тесты через Docker
docker run --rm -v "$PWD/backend":/app -v "$HOME/.m2":/root/.m2 -w /app \
  maven:3.9-eclipse-temurin-21 mvn -B test
```

При запущенном стеке доступны e2e-проверки:

```bash
node scripts/e2e-collab.mjs   # REST + WebSocket, один экземпляр
node scripts/e2e-scale.mjs    # синхронизация двух экземпляров (8080 и 8082)
```

Дополнительные UI-сценарии Playwright находятся в локальном каталоге `.e2e/` (исключён из git).
Они требуют отдельного браузера и запускаются против тестового стенда; production-данные для
них не используются.
