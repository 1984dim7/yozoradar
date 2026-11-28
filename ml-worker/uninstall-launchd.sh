#!/bin/bash
set -e

COLLECT_PLIST="$HOME/Library/LaunchAgents/com.prestar.sky-collector.plist"
SYNC_PLIST="$HOME/Library/LaunchAgents/com.prestar.sky-sync.plist"

launchctl unload "$COLLECT_PLIST" 2>/dev/null || true
launchctl unload "$SYNC_PLIST" 2>/dev/null || true
rm -f "$COLLECT_PLIST" "$SYNC_PLIST"

echo "Uninstalled Prestar sky-collector and sky-sync launchd jobs."
