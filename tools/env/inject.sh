#!/usr/bin/env bash
set -euo pipefail

SCENARIO="${1:-}"
CLOUD_URL="${CLAWOPS_CLOUD_URL:-http://127.0.0.1:4200}"

case "$SCENARIO" in
  1) NAME="渠道掉线" ;;
  2) NAME="配置改坏" ;;
  3) NAME="技能崩溃循环" ;;
  4) NAME="子 agent 卡死" ;;
  *)
    echo "用法: ./inject.sh <1|2|3|4>" >&2
    exit 1
    ;;
esac

RESPONSE="$(curl -fsS -X POST "$CLOUD_URL/demo/play?scenario=$SCENARIO")"
echo "[clawops] 已注入场景 $SCENARIO（$NAME）"
echo "  $RESPONSE"
echo "  约 2 秒后出现诊断卡片；确认后约 3 秒完成修复。"
