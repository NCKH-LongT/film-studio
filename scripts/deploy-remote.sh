#!/usr/bin/env bash
set -euo pipefail
set +x

for name in BUILD_NUMBER FILM_DEPLOY_KEY FILM_DEPLOY_USER FILM_DEPLOY_HOST FILM_DEPLOY_KNOWN_HOSTS FILM_PROD_ENV_FILE; do
  if [[ -z "${!name:-}" ]]; then
    printf 'Missing Jenkins variable: %s\n' "$name" >&2
    exit 1
  fi
done

if [[ ! "$FILM_DEPLOY_HOST" =~ ^[a-zA-Z0-9.-]+$ || ! "$FILM_DEPLOY_USER" =~ ^[a-zA-Z_][a-zA-Z0-9_.-]*$ ]]; then
  echo 'Invalid deploy host or SSH username' >&2
  exit 1
fi
port="${FILM_DEPLOY_SSH_PORT:-22}"
if [[ ! "$port" =~ ^[0-9]{1,5}$ ]] || (( 10#$port < 1 || 10#$port > 65535 )); then
  echo 'FILM_DEPLOY_SSH_PORT must be between 1 and 65535' >&2
  exit 1
fi
for path in "$FILM_DEPLOY_KEY" "$FILM_DEPLOY_KNOWN_HOSTS" "$FILM_PROD_ENV_FILE"; do
  [[ -s "$path" ]] || { echo 'A deployment credential file is empty or missing' >&2; exit 1; }
done

source_image="film-studio:filmstudio-ci-${BUILD_NUMBER}"
release_tag="git-$(git rev-parse --short=12 HEAD)-${BUILD_NUMBER}"
release_image="film-studio:${release_tag}"
docker image inspect "$source_image" >/dev/null
docker tag "$source_image" "$release_image"

target="${FILM_DEPLOY_USER}@${FILM_DEPLOY_HOST}"
ssh_options=(-i "$FILM_DEPLOY_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$FILM_DEPLOY_KNOWN_HOSTS" -p "$port")
scp_options=(-i "$FILM_DEPLOY_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$FILM_DEPLOY_KNOWN_HOSTS" -P "$port")

local_arch="$(docker image inspect --format '{{.Architecture}}' "$release_image")"
remote_arch="$(ssh "${ssh_options[@]}" "$target" 'docker info --format "{{.Architecture}}"')"
case "$remote_arch" in
  x86_64) remote_arch=amd64 ;;
  aarch64) remote_arch=arm64 ;;
esac
if [[ "$local_arch" != "$remote_arch" ]]; then
  printf 'Image architecture %s differs from server architecture %s\n' "$local_arch" "$remote_arch" >&2
  exit 1
fi

ssh "${ssh_options[@]}" "$target" 'umask 077; mkdir -p "$HOME/film-studio"; rm -rf "$HOME/film-studio/.incoming"; mkdir -m 700 "$HOME/film-studio/.incoming"'
cleanup() {
  ssh "${ssh_options[@]}" "$target" 'rm -rf "$HOME/film-studio/.incoming"' >/dev/null 2>&1 || true
}
trap cleanup EXIT

scp "${scp_options[@]}" docker-compose.yml compose.production.yml scripts/remote-release.sh "$target:film-studio/.incoming/"
scp "${scp_options[@]}" "$FILM_PROD_ENV_FILE" "$target:film-studio/.incoming/.env"
ssh "${ssh_options[@]}" "$target" 'chmod 600 "$HOME/film-studio/.incoming/.env"'

echo "Transferring ${release_image} to ${FILM_DEPLOY_HOST}"
docker save "$release_image" | gzip -1 | ssh "${ssh_options[@]}" "$target" 'bash -o pipefail -c "gzip -dc | docker load >/dev/null"'
ssh "${ssh_options[@]}" "$target" "bash \"\$HOME/film-studio/.incoming/remote-release.sh\" '$release_tag'"
echo "Deployed ${release_image} to ${FILM_DEPLOY_HOST}"
