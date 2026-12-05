#!/usr/bin/env bash
set -euo pipefail

SCENARIO="${1:-}"
STATE_DIR="${HOME:-/home/node}/.openclaw"
CONFIG="$STATE_DIR/openclaw.json"
LOG="/tmp/clawops-scenario-driver.log"

case "$SCENARIO" in
  1) INSTANCE_ID="openclaw-test-channel" ;;
  2) INSTANCE_ID="openclaw-test-config" ;;
  3) INSTANCE_ID="openclaw-test-tool-loop" ;;
  4) INSTANCE_ID="openclaw-test-subagent" ;;
  5) INSTANCE_ID="openclaw-test-gateway-down" ;;
  *)
    echo "Usage: inject.sh <1|2|3|4|5>" >&2
    exit 1
    ;;
esac

export OPENCLAW_STATE_DIR="$STATE_DIR"
export OPENCLAW_CONFIG_PATH="$CONFIG"

echo "[clawops-test] injecting scenario $SCENARIO into the running instance"

case "$SCENARIO" in
  1)
    openclaw config patch --stdin < /opt/clawops/scenario-1.patch.json
    ;;
  2)
    cp "$CONFIG" "$STATE_DIR/openclaw.json.good"
    printf '{"gateway": ' > "$CONFIG"
    pkill -f '[o]penclaw gateway run' || true
    ;;
  3|4)
    printf '%s\n' "$SCENARIO" > "/tmp/clawops-fault-scenario-$SCENARIO"
    ;;
  5)
    pkill -f '[o]penclaw gateway run' || true
    ;;
esac

CLAWOPS_SCENARIO="$SCENARIO" \
CLAWOPS_INSTANCE_ID="$INSTANCE_ID" \
CLAWOPS_CLOUD_URL="${CLAWOPS_CLOUD_URL:-http://host.docker.internal:4200}" \
nohup node /opt/clawops/scenario-driver.mjs >"$LOG" 2>&1 &

sleep 1
echo "[clawops-test] scenario $SCENARIO injected; driver log: $LOG"
