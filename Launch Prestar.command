#!/bin/bash
set -e

cd "$(dirname "$0")"

URL="http://localhost:5173"

if ! command -v npm >/dev/null 2>&1; then
  echo "Error: Node.js / npm was not found in PATH."
  read -r -p "Press Enter to close..."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies (first-time setup)..."
  npm install
fi

if curl -sf "$URL" >/dev/null 2>&1; then
  echo "Prestar is already running at $URL"
  open "$URL"
  exit 0
fi

echo "Starting Prestar Observatory at $URL ..."
(
  for _ in $(seq 1 30); do
    if curl -sf "$URL" >/dev/null 2>&1; then
      open "$URL"
      break
    fi
    sleep 0.5
  done
) &

exec npm run dev -- --port 5173 --strictPort
