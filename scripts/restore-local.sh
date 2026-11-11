#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: scripts/restore-local.sh BACKUP_DIRECTORY" >&2
  exit 2
fi
command -v jq >/dev/null
command -v docker >/dev/null

backup_dir=$(cd -- "$1" && pwd -P)
(cd "$backup_dir" && sha256sum -c SHA256SUMS)
config=$(docker compose config --format json)
project=$(jq -r '.name' <<<"$config")
if [[ "$project" != "$(cat "$backup_dir/compose-project.txt")" ]]; then
  echo "Compose project name differs from backup; refusing restore" >&2
  exit 2
fi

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
  docker run --rm --entrypoint sh --mount "type=volume,source=$volume,target=/data" \
    --mount "type=bind,source=$backup_dir,target=/backup,readonly" postgres:16-alpine \
    -c 'find /data -mindepth 1 -maxdepth 1 -exec rm -rf -- {} + && tar -xzf "/backup/$1.tar.gz" -C /data' sh "$service"
done
echo "Restore finished from $backup_dir"
