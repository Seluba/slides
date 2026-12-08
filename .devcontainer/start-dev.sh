#!/usr/bin/env bash
set -euo pipefail

PORT="${PORT:-4321}"
LOG_FILE="/tmp/slides-web.log"

if curl -fsS "http://127.0.0.1:${PORT}/" >/dev/null 2>&1; then
	echo "[slides] viewer + /mcp already running on port ${PORT}"
	exit 0
fi

echo "[slides] starting viewer + /mcp on ${HOST:-0.0.0.0}:${PORT} (logs: ${LOG_FILE})"
nohup pnpm dev >"${LOG_FILE}" 2>&1 </dev/null &
