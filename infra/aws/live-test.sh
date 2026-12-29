#!/usr/bin/env bash
set -euo pipefail

STEP="${1:?usage: live-test.sh prepare|test|restart|down|clean}"
ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
STACK_NAME="${FIDUCY_STACK_NAME:-fiducy-prototype}"
export AWS_REGION="${AWS_REGION:-us-east-2}" AWS_PAGER=""
export AWS_DEFAULT_REGION="$AWS_REGION"
STATE_FILE="${FIDUCY_LIVE_TEST_STATE:?Set FIDUCY_LIVE_TEST_STATE to a new file outside the repository}"
NAME=fiducy-shares-live-test
PARAMETER=/fiducy/shares-live-test
RECORDS_TABLE="$NAME-records"
VAULT_TABLE="$NAME-vault"
WINDOW_ORIGIN=http://localhost:4810
PAGE_ORIGIN=http://localhost:4811
SAFETY_STOP_MINUTES=50

log() { echo "[live-test $(date -u +%H:%M:%S)] $*"; }
stop_with() { echo "[live-test] $*" >&2; exit 1; }
read_state() { jq -r --arg name "$1" '.[$name] // empty' "$STATE_FILE"; }
write_state() {
  local updated
  updated=$(jq --arg name "$1" --arg value "$2" '.[$name] = $value' "$STATE_FILE")
  printf '%s\n' "$updated" > "$STATE_FILE"
}
read_output() {
  aws cloudformation describe-stacks --stack-name "$STACK_NAME" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}
read_instance_state() {
  aws ec2 describe-instances --instance-ids "$(read_state instanceID)" \
    --query 'Reservations[0].Instances[0].State.Name' --output text
}

create_key_policy() {
  jq -cn --arg root "arn:aws:iam::$(read_state account):root" --arg host "$(read_state hostRole)" \
    --arg pcr0 "$1" --arg pcr16 "$2" '{Version: "2012-10-17", Statement: [
      {Sid: "AccountAdministration", Effect: "Allow", Principal: {AWS: $root}, Action: "kms:*", Resource: "*"},
      {Sid: "TheTestHost", Effect: "Allow", Principal: {AWS: $host}, Resource: "*",
        Action: ["kms:Encrypt", "kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKeyWithoutPlaintext"]},
      {Sid: "DecryptOnlyInsideTheEnclave", Effect: "Deny", Principal: "*", Action: "kms:Decrypt", Resource: "*",
        Condition: {StringNotEqualsIgnoreCase: {"kms:RecipientAttestation:ImageSha384": $pcr0}}},
      {Sid: "DecryptOnlyWithThePinnedConfig", Effect: "Deny", Principal: "*", Action: "kms:Decrypt", Resource: "*",
        Condition: {StringNotEqualsIgnoreCase: {"kms:RecipientAttestation:PCR16": $pcr16}}},
      {Sid: "NoReEncrypt", Effect: "Deny", Principal: "*", Action: "kms:ReEncrypt*", Resource: "*"},
      {Sid: "NobodyKnowsTheSecretsOfTheEnclave", Effect: "Deny", Principal: "*", Resource: "*",
        Action: ["kms:Encrypt", "kms:GenerateDataKey", "kms:GenerateDataKeyPair", "kms:GenerateDataKeyPairWithoutPlaintext"],
        Condition: {StringEquals: {"kms:EncryptionContext:fiducyPurpose": ["app-key-check", "ticket-key"]}}}]}'
}

create_table() {
  local table="$1" policy
  aws dynamodb create-table --table-name "$table" --billing-mode PAY_PER_REQUEST \
    --attribute-definitions AttributeName=keyID,AttributeType=S \
    --key-schema AttributeName=keyID,KeyType=HASH --sse-specification Enabled=true >/dev/null
  aws dynamodb wait table-exists --table-name "$table"
  aws dynamodb update-time-to-live --table-name "$table" \
    --time-to-live-specification Enabled=true,AttributeName=expiresAt >/dev/null
  policy=$(jq -cn --arg host "$(read_state hostRole)" \
    --arg table "arn:aws:dynamodb:$AWS_REGION:$(read_state account):table/$table" \
    '{Version: "2012-10-17", Statement: [{Effect: "Allow", Principal: {AWS: $host}, Resource: $table,
      Action: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:UpdateItem"]}]}')
  aws dynamodb put-resource-policy --policy "$policy" \
    --resource-arn "arn:aws:dynamodb:$AWS_REGION:$(read_state account):table/$table" >/dev/null
}

record_host() {
  local instance public_ip profile shutdown_behavior
  umask 077
  [ ! -e "$STATE_FILE" ] || stop_with "$STATE_FILE exists. Run clean for the last test first."
  echo '{}' > "$STATE_FILE"
  instance=$(read_output InstanceId)
  public_ip=$(read_output PublicIp)
  write_state instanceID "$instance"
  write_state bucket "$(read_output BucketName)"
  write_state account "$(aws sts get-caller-identity --query Account --output text)"
  [ "$(read_instance_state)" = stopped ] || stop_with "$instance is not stopped, so it may be in use"
  shutdown_behavior=$(aws ec2 describe-instance-attribute --instance-id "$instance" \
    --attribute instanceInitiatedShutdownBehavior --query InstanceInitiatedShutdownBehavior.Value --output text)
  [ "$shutdown_behavior" = stop ] || stop_with "A shutdown inside $instance would $shutdown_behavior it"
  profile=$(aws ec2 describe-instances --instance-ids "$instance" \
    --query 'Reservations[0].Instances[0].IamInstanceProfile.Arn' --output text)
  write_state hostRole "$(aws iam get-instance-profile --instance-profile-name "${profile##*/}" \
    --query 'InstanceProfile.Roles[0].Arn' --output text)"
  write_state gatewayHost "shares.${public_ip//./-}.sslip.io"
  write_state gatewayURL "https://$(read_state gatewayHost)"
  write_state gatewayToken "$(openssl rand -hex 32)"
  write_state appSecret "$(openssl rand -hex 32)"
}

create_test_resources() {
  local key_id ciphertext config
  key_id=$(aws kms create-key --description "$NAME, safe to delete" \
    --policy "$(create_key_policy none none)" --query KeyMetadata.Arn --output text)
  write_state keyID "$key_id"
  write_state recordsTable "$RECORDS_TABLE"
  create_table "$RECORDS_TABLE"
  write_state vaultTable "$VAULT_TABLE"
  create_table "$VAULT_TABLE"
  ciphertext=$(aws kms encrypt --key-id "$key_id" --encryption-context fiducyPurpose=gateway-token \
    --plaintext "$(read_state gatewayToken | tr -d '\n' | base64 -w0)" --query CiphertextBlob --output text)
  config=$(jq -cnS --arg controlPlaneURL http://127.0.0.1:9100 --arg gatewayTokenCiphertext "$ciphertext" \
    --arg keysTable "$RECORDS_TABLE" --arg kmsKeyID "$key_id" --arg publicHost "$(read_state gatewayHost)" \
    --arg region "$AWS_REGION" --arg vaultTable "$VAULT_TABLE" --arg windowOrigin "$WINDOW_ORIGIN" '$ARGS.named')
  write_state enclavePCR16 "$({ head -c 48 /dev/zero; printf '%s' "$config" | openssl dgst -sha384 -binary; } |
    openssl dgst -sha384 -r | cut -d' ' -f1)"
  write_state parameter "$PARAMETER"
  aws ssm put-parameter --name "$PARAMETER" --type String --value "$config" >/dev/null
}

upload_test_release() {
  local work_dir
  work_dir=$(mktemp -d)
  cp -R "$ROOT_DIR/enclave" "$work_dir/enclave"
  cp "$ROOT_DIR/infra/aws/parent/live-test-host.sh" "$work_dir/"
  (cd "$ROOT_DIR" && bun build packages/window/tests/live/entry.ts --target=bun \
    --outfile="$work_dir/enclave/gateway.js" >/dev/null)
  jq -n --arg hash "$(read_state appSecret | tr -d '\n' | sha256sum | cut -d' ' -f1)" --arg origin "$PAGE_ORIGIN" \
    '[{name: "Live test", appID: "app_live", appSecretHash: $hash, monthlyRequestLimitPerKey: 1000,
      allowedOrigins: [$origin], revokedKeyIDs: []}]' > "$work_dir/enclave/apps.json"
  cat >> "$work_dir/enclave/Dockerfile" <<EOF
COPY apps.json /app/apps.json
ENV FIDUCY_ENCLAVE_CONFIG_PARAMETER=$PARAMETER \
    FIDUCY_GATEWAY_PUBLIC_URL=http://127.0.0.1:8787 \
    FIDUCY_MOCK_PROVIDERS=true
EOF
  # shellcheck disable=SC2016
  sed -e 's|fiducy-enclave:${FIDUCY_RELEASE_COMMIT}|fiducy-live-test:test|' \
    -e 's|fiducy-gateway-app:${FIDUCY_RELEASE_COMMIT}|fiducy-live-test-app:test|' \
    "$ROOT_DIR/enclave/enclaver.template.yaml" > "$work_dir/enclave/enclaver.yaml"
  tar -czf "$work_dir/release.tar.gz" -C "$work_dir" enclave live-test-host.sh
  aws s3 cp --quiet "$work_dir/release.tar.gz" "s3://$(read_state bucket)/$NAME/release.tar.gz"
  rm -rf "$work_dir"
}

run_on_host() {
  local parameters command_id status
  parameters=$(jq -cn '{commands: $ARGS.positional, executionTimeout: ["1500"]}' --args "$@")
  command_id=$(aws ssm send-command --instance-ids "$(read_state instanceID)" \
    --document-name AWS-RunShellScript --comment "$NAME" --parameters "$parameters" \
    --query Command.CommandId --output text)
  status=Pending
  while [[ "$status" =~ ^(Pending|InProgress|Delayed)$ ]]; do
    sleep 4
    status=$(aws ssm get-command-invocation --command-id "$command_id" \
      --instance-id "$(read_state instanceID)" --query Status --output text 2>/dev/null || echo Pending)
  done
  aws ssm get-command-invocation --command-id "$command_id" --instance-id "$(read_state instanceID)" \
    --query StandardOutputContent --output text
  [ "$status" = Success ] && return 0
  aws ssm get-command-invocation --command-id "$command_id" --instance-id "$(read_state instanceID)" \
    --query StandardErrorContent --output text >&2
  return 1
}

run_test_enclave() {
  run_on_host "set -e" "export FIDUCY_LIVE_TEST_HOST=$(read_state gatewayHost) FIDUCY_LIVE_TEST_TRIES=${1:-60}" \
    "bash /opt/fiducy-live-test/live-test-host.sh run"
}

pin_key() {
  aws kms put-key-policy --key-id "$(read_state keyID)" --policy-name default \
    --policy "$(create_key_policy "$1" "$2")"
}

wait_until_reachable() {
  for _ in $(seq 1 60); do
    [ "$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$(read_state instanceID)" \
      --query 'InstanceInformationList[0].PingStatus' --output text)" = Online ] && return 0
    sleep 5
  done
  stop_with "The host never came online"
}

bring_up() {
  local output pcr0
  log "Turning the server on"
  write_state startedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  aws ec2 start-instances --instance-ids "$(read_state instanceID)" >/dev/null
  aws ec2 wait instance-running --instance-ids "$(read_state instanceID)"
  wait_until_reachable
  log "Building the test enclave, with a shutdown in $SAFETY_STOP_MINUTES minutes as a safety net"
  output=$(run_on_host "set -e" "shutdown -h +$SAFETY_STOP_MINUTES" "mkdir -p /opt/fiducy-live-test" \
    "aws s3 cp --quiet --region $AWS_REGION s3://$(read_state bucket)/$NAME/release.tar.gz /opt/fiducy-live-test/" \
    "tar -xzf /opt/fiducy-live-test/release.tar.gz -C /opt/fiducy-live-test" \
    "bash /opt/fiducy-live-test/live-test-host.sh build")
  pcr0=$(sed -n 's/^PCR0=//p' <<< "$output")
  [[ "$pcr0" =~ ^[0-9a-f]{96}$ ]] || stop_with "No image hash from the build: $output"
  write_state enclavePCR0 "$pcr0"
  log "The test key now trusts image $pcr0 with config $(read_state enclavePCR16)"
  pin_key "$pcr0" "$(read_state enclavePCR16)"
  sleep 10
  output=$(run_test_enclave)
  echo "$output"
  [[ "$output" == HEALTHY* ]] || stop_with "The test enclave did not start"
}

restart_enclave() {
  local output
  output=$(run_test_enclave)
  echo "$output"
  [[ "$output" == HEALTHY* ]]
}

check_wrong_config() {
  local output
  pin_key "$(read_state enclavePCR0)" "$(printf '00%.0s' {1..48})"
  sleep 15
  output=$(run_test_enclave 25)
  echo "$output"
  if [[ "$output" == NOT_HEALTHY* && "$output" == *AccessDenied* ]]; then
    echo "PASS  Use: KMS refuses an enclave with a config nobody pinned"
  else
    echo "FAIL  Use: KMS refuses an enclave with a config nobody pinned"
    return 1
  fi
}

bring_down() {
  if [ "$(read_instance_state)" = running ]; then
    timeout 90 bash "$0" host-clean || log "The host files were not cleaned"
  fi
  aws ec2 stop-instances --instance-ids "$(read_state instanceID)" >/dev/null
  aws ec2 wait instance-stopped --instance-ids "$(read_state instanceID)"
  log "The server is $(read_instance_state)"
}

test_live() {
  local result=0
  trap bring_down EXIT
  bring_up
  FIDUCY_LIVE_TEST_RESTART="bash '$0' restart" bun "$ROOT_DIR/packages/window/tests/live/run.ts" || result=1
  run_on_host "docker logs --tail 60 fiducy-live-test 2>&1" || true
  check_wrong_config || result=1
  return "$result"
}

clean_resources() {
  local table
  [ "$(read_instance_state)" = stopped ] || stop_with "Run down first"
  for table in "$(read_state recordsTable)" "$(read_state vaultTable)"; do
    [ -z "$table" ] || aws dynamodb delete-table --table-name "$table" >/dev/null
  done
  [ -z "$(read_state parameter)" ] || aws ssm delete-parameter --name "$(read_state parameter)"
  aws s3 rm --quiet "s3://$(read_state bucket)/$NAME/release.tar.gz"
  [ -z "$(read_state keyID)" ] || aws kms schedule-key-deletion --key-id "$(read_state keyID)" \
    --pending-window-in-days 7 --query DeletionDate --output text
  rm -f "$STATE_FILE"
  log "The test key, tables, settings and release are gone"
}

case "$STEP" in
  prepare)
    record_host
    create_test_resources
    upload_test_release
    log "Ready"
    ;;
  test) test_live ;;
  restart) restart_enclave ;;
  host-clean) run_on_host "bash /opt/fiducy-live-test/live-test-host.sh clean" ;;
  down) bring_down ;;
  clean) clean_resources ;;
  *) stop_with "Unknown step $STEP" ;;
esac
