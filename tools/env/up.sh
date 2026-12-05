#!/usr/bin/env bash
set -euo pipefail

ENV_DIR_NIX="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT_NIX="$(cd "$ENV_DIR_NIX/../.." && pwd)"

if command -v cygpath >/dev/null 2>&1; then
  ENV_DIR="$(cygpath -w "$ENV_DIR_NIX")"
  REPO_ROOT="$(cygpath -w "$REPO_ROOT_NIX")"
else
  ENV_DIR="$ENV_DIR_NIX"
  REPO_ROOT="$REPO_ROOT_NIX"
fi

RUNTIME_DIR="$ENV_DIR/runtime"
STATE_DIR="$RUNTIME_DIR/state"
CONFIG_PATH="$STATE_DIR/openclaw.json"
WORKSPACE_DIR="$RUNTIME_DIR/workspace"
PLUGIN_DIR="$REPO_ROOT/apps/agent-plugin"
PORT="${CLAWOPS_GATEWAY_PORT:-18790}"
SIDECAR_URL="${CLAWOPS_SIDECAR_URL:-http://127.0.0.1:18791}"
CLOUD_URL="${CLAWOPS_CLOUD_URL:-http://127.0.0.1:4100}"
INSTANCE_ID="${CLAWOPS_INSTANCE_ID:-demo-01}"
INSTANCE_TOKEN="${CLAWOPS_INSTANCE_TOKEN:-}"
EXPECTED_VERSION="2026.12.1"
RESET=0

for arg in "$@"; do
  case "$arg" in
    --reset|-Reset) RESET=1 ;;
    *) echo "未知参数: $arg" >&2; exit 2 ;;
  esac
done

if [[ "$RESET" == "1" ]]; then
  rm -rf "$RUNTIME_DIR"
fi

export OPENCLAW_HOME="$RUNTIME_DIR/home"
export OPENCLAW_STATE_DIR="$STATE_DIR"
export OPENCLAW_CONFIG_PATH="$CONFIG_PATH"

if ! command -v openclaw >/dev/null 2>&1; then
  echo "OpenClaw 未安装。先运行: npm install -g openclaw@$EXPECTED_VERSION --allow-scripts=openclaw" >&2
  exit 1
fi

VERSION="$(openclaw --version)"
if [[ "$VERSION" != *"$EXPECTED_VERSION"* ]]; then
  echo "环境包锁定 OpenClaw $EXPECTED_VERSION，当前版本: $VERSION" >&2
  exit 1
fi

mkdir -p "$STATE_DIR" "$WORKSPACE_DIR"

if [[ ! -f "$CONFIG_PATH" ]]; then
  echo "[clawops] 初始化隔离实例 $INSTANCE_ID ..."
  openclaw onboard --non-interactive --accept-risk --auth-choice skip \
    --mode local --gateway-port "$PORT" --gateway-bind loopback \
    --skip-health --skip-channels --skip-skills --skip-ui --no-install-daemon \
    --workspace "$WORKSPACE_DIR"
fi

SIDECAR_ENTRY="$REPO_ROOT/apps/sidecar/standalone.mjs"
if [[ ! -f "$SIDECAR_ENTRY" ]]; then
  echo "[clawops] 构建边车 bundle ..."
  node "$REPO_ROOT/tools/onboard/build-sidecar.mjs"
fi

if ! openclaw plugins inspect clawops-agent --json >/dev/null 2>&1; then
  echo "[clawops] 挂载伴侣插件 ..."
  if [ ! -f "$PLUGIN_DIR/dist/index.js" ]; then
    node "$REPO_ROOT/tools/onboard/build-plugin.mjs"
  fi
  openclaw plugins install --link "$PLUGIN_DIR" --force --accept-capabilities
fi

TOKEN_FIELD=""
if [[ -n "$INSTANCE_TOKEN" ]]; then
  TOKEN_FIELD=",\"instanceToken\":\"$INSTANCE_TOKEN\""
fi
printf '%s' "{\"plugins\":{\"entries\":{\"clawops-agent\":{\"enabled\":true,\"config\":{\"sidecarUrl\":\"$SIDECAR_URL\",\"sidecarEntry\":\"$SIDECAR_ENTRY\",\"cloudUrl\":\"$CLOUD_URL\",\"gatewayUrl\":\"http://127.0.0.1:$PORT\",\"instanceId\":\"$INSTANCE_ID\"$TOKEN_FIELD,\"reportEnabled\":true},\"hooks\":{\"allowConversationAccess\":true}}}}}" |
  openclaw config patch --stdin

openclaw plugins inspect clawops-agent --runtime --json >/dev/null

echo ""
echo "[clawops] 环境已就绪"
echo "  Gateway : http://127.0.0.1:$PORT/"
echo "  Instance: $INSTANCE_ID"
echo "  Sidecar : $SIDECAR_URL"
echo "  Paired  : $(if [[ -n "$INSTANCE_TOKEN" ]]; then echo yes; else echo 'no (run the onboarding command first)'; fi)"
echo "  Config  : $CONFIG_PATH"
echo "  停止    : Ctrl+C"
echo ""

exec openclaw gateway run --port "$PORT"
