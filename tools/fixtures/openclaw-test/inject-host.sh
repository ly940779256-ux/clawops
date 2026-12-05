#!/usr/bin/env bash
set -euo pipefail

SCENARIO="${1:-}"
SERVICE="${2:-openclaw}"
COMPOSE_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/compose.yml"

case "$SCENARIO" in
  1|2|3|4|5) ;;
  *)
    echo "Usage: ./inject-host.sh <1|2|3|4|5> [service]" >&2
    exit 1
    ;;
esac

CONTAINER="$(docker compose -f "$COMPOSE_FILE" ps -q "$SERVICE")"
if [[ -z "$CONTAINER" ]]; then
  echo "Service '$SERVICE' is not running. Start it first." >&2
  exit 1
fi

MSYS_NO_PATHCONV=1 docker exec -u node "$CONTAINER" /opt/clawops/inject.sh "$SCENARIO"
echo "[clawops] Scenario $SCENARIO injected into $SERVICE ($CONTAINER)"
