#!/usr/bin/env bash
set -euo pipefail
set +x

mode="${1:-deploy}"
[[ "$mode" == deploy || "$mode" == --check ]] || { echo 'Usage: deploy-local.sh [--check]' >&2; exit 2; }
[[ "${BUILD_NUMBER:-}" =~ ^[0-9]+$ ]] || { echo 'BUILD_NUMBER must be numeric' >&2; exit 1; }
[[ -s "${FILM_PROD_ENV_FILE:-}" ]] || { echo 'filmstudio-prod-env must be a nonempty Secret File' >&2; exit 1; }
source_image="film-studio:filmstudio-ci-${BUILD_NUMBER}"
tag="git-$(git rev-parse --short=12 HEAD)-${BUILD_NUMBER}"
if [[ "$mode" == deploy ]]; then
  docker image inspect "$source_image" >/dev/null
  docker tag "$source_image" "film-studio:$tag"
fi

check_root=''
if [[ "$mode" == --check ]]; then check_root="$(mktemp -d)"; fi
root="${check_root:-${FILM_DEPLOY_ROOT:-$HOME/film-studio}}"
stage="$root/.incoming"
previous="$root/.previous"
mkdir -p "$root"
chmod 700 "$root"
rm -rf "$stage"
mkdir -m 700 "$stage"
trap 'rm -rf "$stage"; if [[ -n "$check_root" ]]; then rmdir "$check_root"; fi' EXIT
cp docker-compose.yml compose.production.yml "$stage/"
install -m 600 "$FILM_PROD_ENV_FILE" "$stage/.env"
cd "$root"
for file in docker-compose.yml compose.production.yml .env; do
  [[ -s "$stage/$file" ]] || { echo "Missing staged file: $file" >&2; exit 1; }
done
chmod 600 "$stage/.env"

read_value() { sed -n "s/^$1=//p" "$2" | tail -n 1; }
postgres="$(read_value FILM_POSTGRES_PASSWORD "$stage/.env")"
[[ -n "$postgres" ]] || postgres="$(read_value POSTGRES_PASSWORD "$stage/.env")"
if [[ -z "$postgres" ]]; then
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
fi

compose() {
  local image_tag="$1" directory="$2"
  shift 2
  FILM_DEPLOY_IMAGE_TAG="$image_tag" docker compose \
    -p filmstudio-prod \
    --env-file "$directory/.env" \
    -f "$directory/docker-compose.yml" \
    -f "$directory/compose.production.yml" \
    --profile app "$@"
}

validate_env() {
  local file="$1" jwt postgres s3 frontend
  jwt="$(read_value FILM_JWT_SECRET "$file")"
  [[ -n "$jwt" ]] || jwt="$(read_value JWT_SECRET "$file")"
  postgres="$(read_value FILM_POSTGRES_PASSWORD "$file")"
  [[ -n "$postgres" ]] || postgres="$(read_value POSTGRES_PASSWORD "$file")"
  s3="$(read_value FILM_S3_SECRET_KEY "$file")"
  [[ -n "$s3" ]] || s3="$(read_value S3_SECRET_KEY "$file")"
  frontend="$(read_value FILM_FRONTEND_URL "$file")"
  [[ -n "$frontend" ]] || frontend="$(read_value FRONTEND_URL "$file")"
  [[ "${#jwt}" -ge 32 ]] || { echo 'Add JWT_SECRET (at least 32 characters) to filmstudio-prod-env' >&2; return 1; }
  [[ "$postgres" =~ ^[a-zA-Z0-9_-]+$ ]] || { echo 'POSTGRES_PASSWORD must use letters, digits, _ or -' >&2; return 1; }
  [[ "$postgres" != film_dev_only && "$postgres" != film ]] || { echo 'Replace the development PostgreSQL password in filmstudio-prod-env' >&2; return 1; }
  [[ "${#s3}" -ge 8 ]] || { echo 'Add S3_SECRET_KEY (at least 8 characters) to filmstudio-prod-env' >&2; return 1; }
  [[ -n "$frontend" ]] || { echo 'Add FRONTEND_URL to filmstudio-prod-env' >&2; return 1; }
}

validate_env "$stage/.env"
compose "$tag" "$stage" config --quiet
if [[ "$mode" == --check ]]; then
  echo 'Production env and Compose configuration are valid'
  exit 0
fi
docker image inspect "film-studio:$tag" >/dev/null

old_tag=''
if [[ -f .release-tag ]]; then
  old_tag="$(cat .release-tag)"
  [[ "$old_tag" =~ ^[a-zA-Z0-9._-]+$ ]] || { echo 'Invalid previous release tag' >&2; exit 1; }
  for file in docker-compose.yml compose.production.yml .env; do
    [[ -s "$file" ]] || { echo "Previous release is missing $file" >&2; exit 1; }
  done
fi

rm -rf "$previous"
mkdir -m 700 "$previous"
if [[ -n "$old_tag" ]]; then
  cp docker-compose.yml compose.production.yml .env .release-tag "$previous/"
  chmod 600 "$previous/.env"
fi

install -m 600 "$stage/.env" .env.next
install -m 644 "$stage/docker-compose.yml" docker-compose.yml.next
install -m 644 "$stage/compose.production.yml" compose.production.yml.next
mv .env.next .env
mv docker-compose.yml.next docker-compose.yml
mv compose.production.yml.next compose.production.yml

check_endpoint() {
  local service="$1" url="$2" attempt
  for attempt in {1..60}; do
    if compose "$tag" "$root" exec -T "$service" node -e '
      fetch(process.argv[1], { redirect: "manual", signal: AbortSignal.timeout(2000) })
        .then(response => { if (response.status >= 400) process.exitCode = 1; })
        .catch(() => { process.exitCode = 1; });
    ' "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  echo "Health check failed: $service" >&2
  return 1
}

deploy() {
  local running service
  compose "$tag" "$root" up -d --no-build --pull missing api web ai-worker media-worker render-worker || return 1
  check_endpoint api 'http://127.0.0.1:43181/v1/health' || return 1
  check_endpoint web 'http://127.0.0.1:43180/' || return 1
  running="$(compose "$tag" "$root" ps --status running --services)" || return 1
  for service in postgres redis minio api web ai-worker media-worker render-worker; do
    if ! grep -Fxq "$service" <<< "$running"; then
      echo "Service is not running: $service" >&2
      return 1
    fi
  done
}

if deploy; then
  printf '%s\n' "$tag" > .release-tag
  compose "$tag" "$root" ps
  echo "Release $tag is healthy"
  exit 0
fi

echo "Release $tag failed; restoring previous release" >&2
if [[ -n "$old_tag" ]]; then
  cp "$previous/docker-compose.yml" "$previous/compose.production.yml" "$previous/.env" "$previous/.release-tag" "$root/"
  chmod 600 .env
  tag="$old_tag"
  if deploy; then
    echo "Restored release $old_tag" >&2
  else
    echo "Rollback of $old_tag also failed; inspect server containers" >&2
  fi
else
  compose "$tag" "$root" stop api web ai-worker media-worker render-worker >/dev/null 2>&1 || true
  rm -f .release-tag
fi
exit 1
