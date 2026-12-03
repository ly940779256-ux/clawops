#!/usr/bin/env bash
set -euo pipefail

STATE_DIR="${HOME:-/home/node}/.openclaw"
SEED_DIR="/opt/clawops/seed"

echo "[clawops-test] preparing a clean normal OpenClaw instance"
rm -rf "$STATE_DIR"
mkdir -p "$STATE_DIR"
cp -a "$SEED_DIR"/. "$STATE_DIR"/

export OPENCLAW_STATE_DIR="$STATE_DIR"
export OPENCLAW_CONFIG_PATH="$STATE_DIR/openclaw.json"

openclaw config set gateway.bind lan >/dev/null

echo "[clawops-test] starting normal Gateway"
openclaw gateway run --port 18789 &
GATEWAY_PID=$!

trap 'kill "$GATEWAY_PID" 2>/dev/null || true; exit 0' INT TERM
wait "$GATEWAY_PID" || true
trap - INT TERM

echo "[clawops-test] Gateway stopped; container remains available for inspection"
exec sleep infinity
