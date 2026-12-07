#!/usr/bin/env bash
# Выкладка демо на свой сервер с Docker: копирует проект и пересобирает контейнер.
# Пользователь и ключ берутся из ~/.ssh/config. Пример: DEPLOY_HOST=my-server bash deploy/deploy.sh
set -euo pipefail

: "${DEPLOY_HOST:?Укажите DEPLOY_HOST — хост из ~/.ssh/config или user@host}"
DIR="${DEPLOY_DIR:-time-tracker}"

cd "$(dirname "$0")/.."

rsync -az --delete \
  --exclude .git/ --exclude .github/ --exclude .claude/ --exclude node_modules/ --exclude data/ \
  --exclude .env --exclude .DS_Store \
  ./ "$DEPLOY_HOST:$DIR/"

ssh "$DEPLOY_HOST" "cd $DIR && docker compose up --build -d && docker compose ps"
