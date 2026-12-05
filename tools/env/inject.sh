#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCENARIO=""
LOCAL=0
CLOUD_URL="${CLAWOPS_CLOUD_URL:-http://127.0.0.1:4200}"

for arg in "$@"; do
  case "$arg" in
    1|2|3|4|5) SCENARIO="$arg" ;;
    --local) LOCAL=1 ;;
    *)
      echo "用法: ./inject.sh <1|2|3|4|5> [--local]" >&2
      exit 1
      ;;
  esac
done

case "$SCENARIO" in
  1) NAME="渠道掉线" ;;
  2) NAME="配置改坏" ;;
  3) NAME="技能崩溃循环" ;;
  4) NAME="子 agent 卡死" ;;
  5) NAME="整个龙虾挂掉" ;;
  *)
    echo "用法: ./inject.sh <1|2|3|4|5> [--local]" >&2
    exit 1
    ;;
esac

if [[ "$LOCAL" == "1" ]]; then
  if [[ "$SCENARIO" != "5" ]]; then
    echo "--local 目前只支持场景 5" >&2
    exit 1
  fi
  if command -v powershell >/dev/null 2>&1; then
    exec powershell -NoProfile -ExecutionPolicy Bypass \
      -File "$SCRIPT_DIR/inject.ps1" 5 -Local
  fi
  echo "本机实机注入目前只支持 Windows PowerShell 环境" >&2
  exit 1
fi

RESPONSE="$(curl -fsS -X POST "$CLOUD_URL/demo/play?scenario=$SCENARIO")"
echo "[clawops] 已注入场景 $SCENARIO（$NAME）"
echo "  $RESPONSE"
echo "  约 2 秒后出现诊断卡片；确认后约 3 秒完成修复。"
