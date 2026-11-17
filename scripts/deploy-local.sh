#!/usr/bin/env bash
set -euo pipefail
set +x

mode="${1:---check}"
case "$mode" in
  --check|prepare|validate|start-data|verify-db|migrate|start-app|health-api|health-web|health-services|finalize|rollback) ;;
  *) echo 'Usage: deploy-local.sh {--check|prepare|validate|start-data|verify-db|migrate|start-app|health-api|health-web|health-services|finalize|rollback}' >&2; exit 2 ;;
esac

root="${FILM_DEPLOY_ROOT:-$HOME/film-studio}"
if [[ "$mode" == --check ]]; then
  root="$(mktemp -d)"
  trap 'rm -rf "$root"' EXIT
fi
stage="$root/.incoming"
previous="$root/.previous"

read_value() { sed -n "s/^$1=//p" "$2" | tail -n 1; }
compose() {
  local image_tag="$1" directory="$2"
  shift 2
  (
    unset FRONTEND_URL FILM_FRONTEND_URL
    FILM_DEPLOY_IMAGE_TAG="$image_tag" docker compose \
      -p filmstudio-prod \
      --env-file "$directory/.env" \
      -f "$directory/docker-compose.yml" \
      -f "$directory/compose.production.yml" \
      --profile app "$@"
  )
}
pending_tag() {
  [[ -s "$root/.pending-tag" ]] || { echo 'No pending release; run Prepare production config first' >&2; return 1; }
  local value
  value="$(cat "$root/.pending-tag")"
  [[ "$value" =~ ^git-[a-f0-9]{12}-[0-9]+$ ]] || { echo 'Invalid pending release tag' >&2; return 1; }
  printf '%s\n' "$value"
}
validate_env() {
  local file="$1" jwt postgres s3 frontend firebase_bucket firebase_key captcha_enabled turnstile_site_key turnstile_secret_key
  jwt="$(read_value FILM_JWT_SECRET "$file")"
  [[ -n "$jwt" ]] || jwt="$(read_value JWT_SECRET "$file")"
  postgres="$(read_value FILM_POSTGRES_PASSWORD "$file")"
  [[ -n "$postgres" ]] || postgres="$(read_value POSTGRES_PASSWORD "$file")"
  s3="$(read_value FILM_S3_SECRET_KEY "$file")"
  [[ -n "$s3" ]] || s3="$(read_value S3_SECRET_KEY "$file")"
  frontend="$(read_value FILM_FRONTEND_URL "$file")"
  [[ -n "$frontend" ]] || frontend="$(read_value FRONTEND_URL "$file")"
  firebase_bucket="$(read_value FIREBASE_STORAGE_BUCKET "$file")"
  firebase_key="$(read_value FIREBASE_SERVICE_ACCOUNT_JSON_BASE64 "$file")"
  captcha_enabled="$(read_value CAPTCHA_ENABLED "$file")"
  turnstile_site_key="$(read_value TURNSTILE_SITE_KEY "$file")"
  turnstile_secret_key="$(read_value TURNSTILE_SECRET_KEY "$file")"
  [[ "${#jwt}" -ge 32 ]] || { echo 'Add JWT_SECRET (at least 32 characters) to filmstudio-prod-env' >&2; return 1; }
  [[ "$postgres" =~ ^[a-zA-Z0-9_-]+$ ]] || { echo 'POSTGRES_PASSWORD must use letters, digits, _ or -' >&2; return 1; }
  [[ "$postgres" != film_dev_only && "$postgres" != film ]] || { echo 'Replace the development PostgreSQL password in filmstudio-prod-env' >&2; return 1; }
  [[ "${#s3}" -ge 8 ]] || { echo 'Add S3_SECRET_KEY (at least 8 characters) to filmstudio-prod-env' >&2; return 1; }
  [[ -n "$frontend" ]] || { echo 'Add FRONTEND_URL to filmstudio-prod-env' >&2; return 1; }
  if [[ "$captcha_enabled" == true ]]; then
    [[ -n "$turnstile_site_key" && -n "$turnstile_secret_key" ]] || { echo 'Set both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY when CAPTCHA_ENABLED=true in filmstudio-prod-env' >&2; return 1; }
  fi
  if [[ -n "$firebase_bucket" || -n "$firebase_key" ]]; then
    [[ -n "$firebase_bucket" && -n "$firebase_key" ]] || { echo 'Set both FIREBASE_STORAGE_BUCKET and FIREBASE_SERVICE_ACCOUNT_JSON_BASE64 in filmstudio-prod-env' >&2; return 1; }
    if ! FIREBASE_KEY_FOR_VALIDATION="$firebase_key" node - "$firebase_bucket" <<'NODE'
const bucket = process.argv[2], encoded = process.env.FIREBASE_KEY_FOR_VALIDATION;
try {
  if (!/^[a-z0-9][a-z0-9._-]{2,200}$/.test(bucket)) throw Error();
  const key = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
  if (key.type !== 'service_account' || !key.client_email || !key.private_key) throw Error();
} catch { process.exitCode = 1; }
NODE
    then
      echo 'Firebase bucket or service-account JSON base64 is invalid in filmstudio-prod-env' >&2
      return 1
    fi
  fi
  if ! node - "$frontend" <<'NODE'
const value = process.argv[2];
try {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.localhost');
  if (url.protocol !== 'https:' || url.origin !== value || local) process.exitCode = 1;
} catch { process.exitCode = 1; }
NODE
  then
    echo 'Set FRONTEND_URL (or FILM_FRONTEND_URL) to the public HTTPS origin in filmstudio-prod-env, without a trailing slash' >&2
    return 1
  fi
}
normalize_postgres_password() {
  local postgres
  postgres="$(read_value FILM_POSTGRES_PASSWORD "$stage/.env")"
  [[ -n "$postgres" ]] || postgres="$(read_value POSTGRES_PASSWORD "$stage/.env")"
  [[ -z "$postgres" ]] || return 0
  if [[ -s "$root/.env" ]]; then
    postgres="$(read_value FILM_POSTGRES_PASSWORD "$root/.env")"
    [[ -n "$postgres" ]] || postgres="$(read_value POSTGRES_PASSWORD "$root/.env")"
  fi
  if [[ -z "$postgres" ]]; then
    postgres="$(node - "$stage/.env" <<'NODE'
const fs = require('node:fs');
const line = fs.readFileSync(process.argv[2], 'utf8').split(/\r?\n/).filter(value => value.startsWith('DATABASE_URL=')).at(-1);
if (line) {
  try { process.stdout.write(decodeURIComponent(new URL(line.slice('DATABASE_URL='.length)).password)); }
  catch { /* Generate a password below when the URL cannot be parsed. */ }
}
NODE
)"
  fi
  if [[ ! "$postgres" =~ ^[a-zA-Z0-9_-]+$ || "$postgres" == film_dev_only || "$postgres" == film ]]; then
    postgres="$(openssl rand -hex 24)"
  fi
  printf '\nPOSTGRES_PASSWORD=%s\n' "$postgres" >> "$stage/.env"
}
prepare_stage() {
  local tag="$1"
  [[ -s "${FILM_PROD_ENV_FILE:-}" ]] || { echo 'filmstudio-prod-env must be a nonempty Secret File' >&2; return 1; }
  mkdir -p "$root"
  chmod 700 "$root"
  rm -rf "$stage"
  mkdir -m 700 "$stage"
  cp docker-compose.yml compose.production.yml "$stage/"
  install -m 600 "$FILM_PROD_ENV_FILE" "$stage/.env"
  normalize_postgres_password
  validate_env "$stage/.env"
  compose "$tag" "$stage" config --quiet
}
check_endpoint() {
  local tag="$1" service="$2" url="$3" attempt
  for attempt in {1..60}; do
    if compose "$tag" "$root" exec -T "$service" node -e '
      fetch(process.argv[1], { redirect: "manual", signal: AbortSignal.timeout(2000) })
        .then(response => { if (response.status >= 400) process.exitCode = 1; })
        .catch(() => { process.exitCode = 1; });
    ' "$url" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  echo "Health check failed: $service" >&2
  return 1
}
database_login() {
  local tag="$1"
  compose "$tag" "$root" exec -T postgres sh -c \
    'PGPASSWORD="$POSTGRES_PASSWORD" psql -h postgres -U film -d filmstudio -X -Atqc "SELECT 1" >/dev/null 2>&1'
}
app_database_login() {
  local tag="$1"
  compose "$tag" "$root" run --rm --no-deps api node -e '
    const { PrismaClient } = require("@prisma/client");
    const db = new PrismaClient();
    db.$queryRawUnsafe("SELECT 1")
      .catch(() => { process.exitCode = 1; })
      .finally(() => db.$disconnect());
  '
}
verify_database() {
  local tag="$1" running reconciled=false
  if ! database_login "$tag"; then
    if [[ -s "$root/.release-tag" ]]; then
      echo 'PostgreSQL password does not match the existing volume; restore the password from the last successful release in filmstudio-prod-env' >&2
      return 1
    fi
    running="$(compose "$tag" "$root" ps --status running --services)"
    if grep -Eq '^(api|web|mcp|ai-worker|media-worker|render-worker)$' <<< "$running"; then
      echo 'PostgreSQL password mismatch while production application containers are running; refusing automatic rotation' >&2
      return 1
    fi
    if [[ "$(compose "$tag" "$root" exec -T postgres psql -U film -d filmstudio -X -Atqc "SELECT rolsuper FROM pg_roles WHERE rolname='film'" 2>/dev/null)" != t ]]; then
      echo 'PostgreSQL password mismatch; local database superuser access is unavailable, so data was left unchanged' >&2
      return 1
    fi
    compose "$tag" "$root" exec -T postgres sh -ec '
      printf "ALTER ROLE film WITH PASSWORD '\''%s'\'';\n" "$POSTGRES_PASSWORD" |
        psql -U film -d filmstudio -X -v ON_ERROR_STOP=1 -q >/dev/null
    '
    database_login "$tag" || { echo 'PostgreSQL password reconciliation did not pass network authentication' >&2; return 1; }
    reconciled=true
  fi
  app_database_login "$tag" || { echo 'API container cannot authenticate to PostgreSQL with its DATABASE_URL; migration was not started' >&2; return 1; }
  if [[ "$reconciled" == true ]]; then
    echo 'PostgreSQL password reconciled for first release; API database connection verified; existing data preserved'
  else
    echo 'PostgreSQL and API database credentials verified'
  fi
}
rollback() {
  [[ -f "$root/.pending-tag" ]] || { echo 'No pending release to roll back'; return 0; }
  local failed_tag old_tag=''
  failed_tag="$(pending_tag)"
  if [[ -s "$previous/.release-tag" ]]; then
    old_tag="$(cat "$previous/.release-tag")"
    [[ "$old_tag" =~ ^git-[a-f0-9]{12}-[0-9]+$ ]] || { echo 'Invalid previous release tag' >&2; return 1; }
    for file in docker-compose.yml compose.production.yml .env .release-tag; do
      [[ -s "$previous/$file" ]] || { echo "Previous release is missing $file" >&2; return 1; }
    done
    install -m 600 "$previous/.env" "$root/.env"
    install -m 644 "$previous/docker-compose.yml" "$root/docker-compose.yml"
    install -m 644 "$previous/compose.production.yml" "$root/compose.production.yml"
    cp "$previous/.release-tag" "$root/.release-tag"
    if [[ -f "$root/.pending-started" ]]; then
      if compose "$old_tag" "$root" config --services | grep -Fxq mcp; then
        compose "$old_tag" "$root" up -d --no-build --pull missing api web mcp ai-worker media-worker render-worker
      else
        compose "$old_tag" "$root" stop mcp >/dev/null 2>&1 || true
        compose "$old_tag" "$root" up -d --no-build --pull missing api web ai-worker media-worker render-worker
      fi
      check_endpoint "$old_tag" api 'http://127.0.0.1:43181/v1/health'
      check_endpoint "$old_tag" web 'http://127.0.0.1:43180/'
    fi
    echo "Restored release $old_tag"
  else
    if [[ -f "$root/.pending-started" ]]; then
      compose "$failed_tag" "$root" stop api web mcp ai-worker media-worker render-worker whisper
    fi
    echo 'First release failed; application containers stopped'
  fi
  rm -f "$root/.pending-tag" "$root/.pending-started"
}

case "$mode" in
  --check)
    prepare_stage "git-$(git rev-parse --short=12 HEAD)-0"
    echo 'Production env and Compose configuration are valid'
    ;;
  prepare)
    [[ "${BUILD_NUMBER:-}" =~ ^[0-9]+$ ]] || { echo 'BUILD_NUMBER must be numeric' >&2; exit 1; }
    if [[ -f "$root/.pending-tag" ]]; then rollback; fi
    tag="git-$(git rev-parse --short=12 HEAD)-${BUILD_NUMBER}"
    image="film-studio:filmstudio-ci-${BUILD_NUMBER}"
    docker image inspect "$image" >/dev/null
    docker tag "$image" "film-studio:$tag"
    docker image inspect "film-studio-whisper:filmstudio-ci-${BUILD_NUMBER}" >/dev/null
    docker tag "film-studio-whisper:filmstudio-ci-${BUILD_NUMBER}" "film-studio-whisper:$tag"
    trap 'rm -rf "$stage"' EXIT
    prepare_stage "$tag"
    rm -rf "$previous"
    mkdir -m 700 "$previous"
    if [[ -f "$root/.release-tag" ]]; then
      for file in docker-compose.yml compose.production.yml .env .release-tag; do
        [[ -s "$root/$file" ]] || { echo "Previous release is missing $file" >&2; exit 1; }
        cp "$root/$file" "$previous/"
      done
      chmod 600 "$previous/.env"
    fi
    rm -f "$root/.pending-started"
    printf '%s\n' "$tag" > "$root/.pending-tag"
    install -m 600 "$stage/.env" "$root/.env"
    install -m 644 "$stage/docker-compose.yml" "$root/docker-compose.yml"
    install -m 644 "$stage/compose.production.yml" "$root/compose.production.yml"
    echo "Prepared release $tag"
    ;;
  validate)
    tag="$(pending_tag)"
    validate_env "$root/.env"
    compose "$tag" "$root" config --quiet
    docker image inspect "film-studio:$tag" >/dev/null
    docker image inspect "film-studio-whisper:$tag" >/dev/null
    echo "Validated release $tag"
    ;;
  start-data)
    tag="$(pending_tag)"
    touch "$root/.pending-started"
    compose "$tag" "$root" up -d --wait --wait-timeout 120 --no-build --pull missing postgres redis minio
    ;;
  verify-db)
    verify_database "$(pending_tag)"
    ;;
  migrate)
    tag="$(pending_tag)"
    compose "$tag" "$root" run --rm --no-deps api pnpm db:migrate
    ;;
  start-app)
    tag="$(pending_tag)"
    compose "$tag" "$root" up -d --no-build --pull missing api web mcp ai-worker media-worker render-worker whisper
    ;;
  health-api)
    check_endpoint "$(pending_tag)" api 'http://127.0.0.1:43181/v1/health'
    echo 'API health check passed'
    ;;
  health-web)
    check_endpoint "$(pending_tag)" web 'http://127.0.0.1:43180/'
    check_endpoint "$(pending_tag)" web 'http://127.0.0.1:43180/.well-known/oauth-authorization-server'
    check_endpoint "$(pending_tag)" web 'http://127.0.0.1:43180/.well-known/oauth-protected-resource'
    echo 'Web health check passed'
    ;;
  health-services)
    tag="$(pending_tag)"
    check_endpoint "$tag" mcp 'http://127.0.0.1:43184/health'
    running="$(compose "$tag" "$root" ps --status running --services)"
    for service in postgres redis minio whisper api web mcp ai-worker media-worker render-worker; do
      grep -Fxq "$service" <<< "$running" || { echo "Service is not running: $service" >&2; exit 1; }
    done
    echo 'All production services are running'
    ;;
  finalize)
    tag="$(pending_tag)"
    compose "$tag" "$root" ps
    printf '%s\n' "$tag" > "$root/.release-tag.next"
    mv "$root/.release-tag.next" "$root/.release-tag"
    rm -f "$root/.pending-tag" "$root/.pending-started"
    echo "Release $tag is healthy"
    ;;
  rollback) rollback ;;
esac
