#!/usr/bin/env bash
set -euo pipefail

SCENARIO="${CLAWOPS_SCENARIO:-1}"
STATE_DIR="${HOME:-/home/node}/.openclaw"
SEED_DIR="/opt/clawops/seed"

echo "[clawops-test] preparing scenario ${SCENARIO}"

rm -rf "$STATE_DIR"
mkdir -p "$STATE_DIR"
cp -a "$SEED_DIR"/. "$STATE_DIR"/

export OPENCLAW_STATE_DIR="$STATE_DIR"
export OPENCLAW_CONFIG_PATH="$STATE_DIR/openclaw.json"

if [[ "$SCENARIO" == "2" ]]; then
  printf '{"gateway": ' > "$STATE_DIR/openclaw.json"
else
  openclaw config set gateway.bind lan >/dev/null
  if [[ "$SCENARIO" == "1" ]]; then
    openclaw config patch --stdin < /opt/clawops/scenario-1.patch.json
  fi
fi

node /opt/clawops/scenario-driver.mjs &
DRIVER_PID=$!

openclaw gateway run --port 18789 &
GATEWAY_PID=$!

trap 'kill "$DRIVER_PID" "$GATEWAY_PID" 2>/dev/null || true' INT TERM

wait "$DRIVER_PID"
wait "$GATEWAY_PID"
