set -eu

OPEN_FILES=16384

prlimit --pid "$PPID" --nofile="$OPEN_FILES:$OPEN_FILES" ||
  echo "Could not raise the open file limit of the enclave's proxy"
ulimit -n "$OPEN_FILES" || echo "Could not raise the open file limit of the gateway"
exec bun /app/gateway.js
