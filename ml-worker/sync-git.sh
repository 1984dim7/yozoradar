#!/bin/bash
set -e

WORKER_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$WORKER_DIR"

NODE_BIN="$(command -v node || true)"
if [ -z "$NODE_BIN" ]; then
  echo "Error: node not found in PATH."
  exit 1
fi

echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Running daily calibration trainer..."
"$NODE_BIN" "$WORKER_DIR/train.mjs"

if [ -d "$WORKER_DIR/.git" ] && git remote get-url origin >/dev/null 2>&1; then
  git add data output/cloud_calibration.json sites.json 2>/dev/null || git add -A
  if ! git diff --cached --quiet; then
    COMMIT_MSG="data: daily sky observations & calibration ($(date -u +"%Y-%m-%d"))"
    git commit -m "$COMMIT_MSG"
    git push origin HEAD
    echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Pushed updates to private remote."
  else
    echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] No new data changes to push."
  fi
else
  echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Skipping git push (not a git repo with origin remote)."
fi
