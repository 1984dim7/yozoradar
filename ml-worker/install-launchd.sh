#!/bin/bash
set -e

WORKER_DIR="$(cd "$(dirname "$0")" && pwd)"
NODE_BIN="$(command -v node)"
PATH_ENV="$(dirname "$NODE_BIN"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

if [ -z "$NODE_BIN" ]; then
  echo "Error: node was not found in PATH."
  exit 1
fi

mkdir -p "$WORKER_DIR/logs" "$WORKER_DIR/data" "$WORKER_DIR/output" "$HOME/Library/LaunchAgents"

COLLECT_PLIST="$HOME/Library/LaunchAgents/com.prestar.sky-collector.plist"
SYNC_PLIST="$HOME/Library/LaunchAgents/com.prestar.sky-sync.plist"

cat > "$COLLECT_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.prestar.sky-collector</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$PATH_ENV</string>
  </dict>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$WORKER_DIR/collect.mjs</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$WORKER_DIR</string>
  <key>StartInterval</key>
  <integer>3600</integer>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$WORKER_DIR/logs/collector.log</string>
  <key>StandardErrorPath</key>
  <string>$WORKER_DIR/logs/collector.err.log</string>
</dict>
</plist>
EOF

cat > "$SYNC_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.prestar.sky-sync</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$PATH_ENV</string>
  </dict>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$WORKER_DIR/sync-git.sh</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$WORKER_DIR</string>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>4</integer>
    <key>Minute</key>
    <integer>15</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>$WORKER_DIR/logs/sync.log</string>
  <key>StandardErrorPath</key>
  <string>$WORKER_DIR/logs/sync.err.log</string>
</dict>
</plist>
EOF

launchctl unload "$COLLECT_PLIST" 2>/dev/null || true
launchctl unload "$SYNC_PLIST" 2>/dev/null || true
launchctl load "$COLLECT_PLIST"
launchctl load "$SYNC_PLIST"

echo "Installed & started launchd agents:"
echo "  • Hourly 65-site collector: $COLLECT_PLIST"
echo "  • Daily train + GitHub push (04:15): $SYNC_PLIST"
echo "Logs: $WORKER_DIR/logs/"
