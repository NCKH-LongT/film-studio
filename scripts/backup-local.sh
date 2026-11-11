#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: scripts/backup-local.sh BACKUP_DIRECTORY" >&2
  exit 2
fi
command -v jq >/dev/null
command -v docker >/dev/null

backup_dir=$(mkdir -p -- "$1" && cd -- "$1" && pwd -P)
if [[ -n "$(find "$backup_dir" -mindepth 1 -maxdepth 1 -print -quit)" ]]; then
  echo "Backup directory must be empty: $backup_dir" >&2
  exit 2
fi

config=$(docker compose config --format json)
project=$(jq -r '.name' <<<"$config")
mapfile -t running < <(docker compose --profile app ps --services --filter status=running)
restart() {
  if ((${#running[@]})); then
    docker compose --profile app up -d "${running[@]}"
  fi
}
trap restart EXIT
docker compose --profile app stop

for service in postgres redis minio; do
  volume=$(jq -r --arg service "$service" '.volumes[$service + "_data"].name' <<<"$config")
  docker run --rm --entrypoint tar --mount "type=volume,source=$volume,target=/data,readonly" \
    --mount "type=bind,source=$backup_dir,target=/backup" postgres:16-alpine \
    -czf "/backup/$service.tar.gz" -C /data .
done
printf '%s\n' "$project" > "$backup_dir/compose-project.txt"
(cd "$backup_dir" && sha256sum *.tar.gz > SHA256SUMS)
echo "Backup saved to $backup_dir"
