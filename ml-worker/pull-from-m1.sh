#!/bin/bash
set -e

WORKER_DIR="$(cd "$(dirname "$0")" && pwd)"
REMOTE="${1:-dim7@air.local}"

mkdir -p "$WORKER_DIR/data" "$WORKER_DIR/output"

echo "Pulling sky observations & calibration model from $REMOTE..."
rsync -avz "$REMOTE:~/prestar-sky-data/data/" "$WORKER_DIR/data/"
rsync -avz "$REMOTE:~/prestar-sky-data/output/" "$WORKER_DIR/output/"

echo "Done! Current observation counts:"
wc -l "$WORKER_DIR"/data/*.jsonl 2>/dev/null || echo "No jsonl files yet."
