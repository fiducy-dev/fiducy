#!/usr/bin/env bash
set -euo pipefail

GATEWAY_HOST="${1:?usage: check-gateway.sh <gateway host>}"
UNIT=fiducy-enclave
FAILURES_FILE="${FIDUCY_RUN_DIR:-/run}/fiducy-health-failures"
MAXIMUM_FAILURES=4
START_SECONDS=600

is_gateway_healthy() {
  curl -fsS --max-time 10 -o /dev/null --resolve "${GATEWAY_HOST}:443:127.0.0.1" \
    "https://${GATEWAY_HOST}/health"
}

read_seconds_since_start() {
  local started_microseconds uptime_seconds
  started_microseconds=$(systemctl show -p ActiveEnterTimestampMonotonic --value "$UNIT")
  read -r uptime_seconds _ < /proc/uptime
  echo $((${uptime_seconds%.*} - started_microseconds / 1000000))
}

if ! systemctl is-active --quiet "$UNIT" || is_gateway_healthy; then
  rm -f "$FAILURES_FILE"
  exit 0
fi

[ "$(read_seconds_since_start)" -ge "$START_SECONDS" ] || exit 0

failures=$(($(cat "$FAILURES_FILE" 2>/dev/null || echo 0) + 1))
echo "$failures" > "$FAILURES_FILE"
echo "The gateway did not answer its health check ($failures of $MAXIMUM_FAILURES)"
[ "$failures" -ge "$MAXIMUM_FAILURES" ] || exit 0

echo "Restarting the enclave"
rm -f "$FAILURES_FILE"
systemctl stop "$UNIT"
nitro-cli terminate-enclave --all >/dev/null 2>&1 || true
systemctl start "$UNIT"
