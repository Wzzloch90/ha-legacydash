#!/usr/bin/env bash
set -euo pipefail

export OPTIONS_PATH="${OPTIONS_PATH:-/data/options.json}"
export DATA_DIR="${DATA_DIR:-/data}"
export PORT="${PORT:-8099}"

mkdir -p "${DATA_DIR}"

echo "[LegacyDash] Starting on port ${PORT} (data dir: ${DATA_DIR})"
exec node /app/src/server.js
