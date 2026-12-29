#!/usr/bin/env bash
set -euo pipefail

STEP="${1:?usage: live-test-host.sh build|run|clean}"
TEST_DIR=/opt/fiducy-live-test
IMAGES_BEFORE="$TEST_DIR/images-before"
export PATH="/usr/local/bin:$PATH" HOME=/root

count_running_enclaves() { nitro-cli describe-enclaves | jq length; }

stop_test_enclave() {
  docker stop -t 20 fiducy-live-test >/dev/null 2>&1 || true
  docker rm -f fiducy-live-test >/dev/null 2>&1 || true
  for _ in $(seq 1 30); do
    [ "$(count_running_enclaves)" = 0 ] && return 0
    nitro-cli terminate-enclave --all >/dev/null 2>&1 || true
    sleep 2
  done
  echo "An enclave is still running" >&2
  return 1
}

build_image() {
  systemctl stop fiducy-enclave
  [ ! -f /swapfile ] || swapon /swapfile 2>/dev/null || true
  docker images -q --no-trunc | sort -u > "$IMAGES_BEFORE"
  cd "$TEST_DIR/enclave"
  docker build -q -t fiducy-live-test-app:test . >/dev/null
  enclaver build -f enclaver.yaml > "$TEST_DIR/enclave-build.json"
  echo "PCR0=$(jq -r .Measurements.PCR0 "$TEST_DIR/enclave-build.json")"
}

run_enclave() {
  stop_test_enclave
  docker run -d --name fiducy-live-test --privileged --device /dev/nitro_enclaves \
    --ulimit nofile=65536:65536 -p 443:443 -p 80:80 fiducy-live-test:test >/dev/null
  for _ in $(seq 1 "${FIDUCY_LIVE_TEST_TRIES:-60}"); do
    if curl -fsS --max-time 5 -o /dev/null --resolve "$FIDUCY_LIVE_TEST_HOST:443:127.0.0.1" \
      "https://$FIDUCY_LIVE_TEST_HOST/health" 2>/dev/null; then
      echo HEALTHY
      return 0
    fi
    sleep 2
  done
  echo NOT_HEALTHY
  docker logs --tail 40 fiducy-live-test 2>&1
}

clean_up() {
  stop_test_enclave || true
  if [ -f "$IMAGES_BEFORE" ]; then
    docker images -q --no-trunc | sort -u | comm -13 "$IMAGES_BEFORE" - | xargs -r docker rmi -f >/dev/null || true
  fi
  rm -rf "$TEST_DIR"
}

case "$STEP" in
  build) build_image ;;
  run) run_enclave ;;
  clean) clean_up ;;
  *) echo "Unknown step $STEP" >&2; exit 2 ;;
esac
