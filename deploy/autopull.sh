#!/usr/bin/env bash
# Despliegue automático de BIMTracker.
# Comprueba la rama indicada y reconstruye los contenedores solo si hay commits nuevos.
set -euo pipefail

REPO_DIR="${REPO_DIR:-$HOME/NavBIMTracker}"
BRANCH="${BRANCH:-main}"
COMPOSE_FILE="deploy/docker-compose.prod.yml"

cd "$REPO_DIR"

# Evita dos ejecuciones solapadas (p. ej. si la reconstrucción tarda más que el intervalo)
exec 9>"$REPO_DIR/.autopull.lock"
flock -n 9 || exit 0

git fetch --quiet origin "$BRANCH"

LOCAL=$(git rev-parse HEAD)
REMOTE=$(git rev-parse "origin/$BRANCH")

if [ "$LOCAL" = "$REMOTE" ]; then
  exit 0
fi

echo "[$(date -Is)] Commit nuevo $REMOTE, desplegando..."
git reset --hard "origin/$BRANCH"
docker compose -f "$COMPOSE_FILE" up -d --build
docker image prune -f
echo "[$(date -Is)] Desplegado $REMOTE"
