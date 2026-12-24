# shellcheck shell=bash
# Shared by deploy.sh, pin.sh and teardown.sh. They run from a machine with AWS credentials, never
# on the host. Expects STACK_NAME, AWS_REGION and ROOT_DIR to be set before it is sourced.

AMI_PARAMETER=/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64
BUILD_INFO_KEY=build-info.json
KEY_STACK_NAME="${STACK_NAME}-key"

USE_COLOR=false
{ [ -t 1 ] || [ -n "${FORCE_COLOR:-}" ]; } && [ -z "${NO_COLOR:-}" ] && USE_COLOR=true

paint() {
  if [ "$USE_COLOR" = true ]; then
    printf '\033[%sm%s\033[0m' "$1" "$2"
  else
    printf '%s' "$2"
  fi
}
label_color() { case "${SCRIPT_LABEL:-aws}" in deploy) echo 36 ;; pin) echo 35 ;; *) echo 34 ;; esac; }
stamp() { printf '%s %s' "$(paint "1;$(label_color)" "[${SCRIPT_LABEL:-aws}]")" "$(paint 2 "$(date -u +%H:%M:%S)")"; }
log() { echo "$(stamp) $*"; }
fail() { echo "$(stamp) $(paint '1;31' "$*")"; }
success() { echo "$(stamp) $(paint '1;32' "$*")"; }
host_lines() { sed "s/^\[fiducy [0-9:]*\]/$(paint '1;34' '&')/"; }
action() {
  echo
  echo "$(stamp) $(paint '1;30;43' ' ACTION ') $(paint 1 "$1")"
  shift
  for line in "$@"; do echo "  $(paint 33 '│') $line"; done
  echo
}
summary() { [ -n "${GITHUB_STEP_SUMMARY:-}" ] && echo "$*" >> "$GITHUB_STEP_SUMMARY" || true; }

stack_exists() { aws cloudformation describe-stacks --stack-name "$1" >/dev/null 2>&1; }

stack_output() {
  aws cloudformation describe-stacks --stack-name "${2:-$STACK_NAME}" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

stack_parameter() {
  aws cloudformation describe-stacks --stack-name "${2:-$STACK_NAME}" \
    --query "Stacks[0].Parameters[?ParameterKey=='$1'].ParameterValue" --output text
}

apply_template() {
  local name="$1" template="$2"
  shift 2
  aws cloudformation deploy --stack-name "$name" --template-file "$template" \
    --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset \
    ${@:+--parameter-overrides "$@"}
}

# The key and its custodian role are a stack of their own, so pin.sh updates nothing else.
deploy_key_stack() { apply_template "$KEY_STACK_NAME" "$ROOT_DIR/infra/aws/key.yaml" "$@"; }

create_key_stack() {
  log "Creating key stack $KEY_STACK_NAME"
  deploy_key_stack "GatewayStackName=$STACK_NAME" "AlertEmail=${FIDUCY_ALERT_EMAIL:-}" \
    "KeyCustodianUserArns=${FIDUCY_KEY_CUSTODIAN_USER_ARNS:?Set FIDUCY_KEY_CUSTODIAN_USER_ARNS to the IAM user ARNs (comma separated) that may pin enclave images}"
}

alert_topic_arn() {
  local arn
  arn=$(stack_output AlertTopicArn "$KEY_STACK_NAME")
  [[ "$arn" != arn:* ]] || echo "$arn"
}

ensure_vault_table() {
  [ -n "${FIDUCY_WINDOW_ORIGIN:-}" ] || return 0
  [ -z "$(stack_output VaultTableName "$KEY_STACK_NAME")" ] || return 0
  log "Adding the table of users' wrapped shares to $KEY_STACK_NAME"
  deploy_key_stack CreateVaultTable=true
}

deploy_stack() {
  local overrides=()
  if ! stack_exists "$STACK_NAME"; then
    stack_exists "$KEY_STACK_NAME" || create_key_stack
    local ami key_arn keys_table
    ami=$(aws ssm get-parameter --name "$AMI_PARAMETER" --query Parameter.Value --output text)
    key_arn=$(stack_output KeyArn "$KEY_STACK_NAME")
    keys_table=$(stack_output KeysTableName "$KEY_STACK_NAME")
    [[ "$key_arn" == arn:* ]] || { fail "Stack $KEY_STACK_NAME has no key. Delete it and deploy again."; return 1; }
    overrides=("AmiId=$ami" "KeyArn=$key_arn" "KeysTableName=$keys_table" "AlertTopicArn=$(alert_topic_arn)"
      "GitHubRepository=${FIDUCY_GITHUB_REPOSITORY:-fiducy-dev/fiducy}"
      "GitHubOIDCProviderArn=${FIDUCY_GITHUB_OIDC_PROVIDER_ARN:-}"
      "EnableGitHubDeploy=${FIDUCY_GITHUB_DEPLOY:-true}")
    log "Creating stack $STACK_NAME with AMI $ami"
  fi
  ensure_vault_table
  local vault_table
  vault_table=$(stack_output VaultTableName "$KEY_STACK_NAME")
  [ -z "$vault_table" ] || overrides+=("VaultTableName=$vault_table")
  apply_template "$STACK_NAME" "$TEMPLATE" ${overrides[@]:+"${overrides[@]}"}
}

read_stack_outputs() {
  INSTANCE_ID=$(stack_output InstanceId)
  PUBLIC_IP=$(stack_output PublicIp)
  KEY_ARN=$(stack_output KeyArn)
  BUCKET=$(stack_output BucketName)
  KEYS_TABLE=$(stack_output KeysTableName)
  VAULT_TABLE=$(stack_output VaultTableName "$KEY_STACK_NAME")
  GATEWAY_HOST="${FIDUCY_GATEWAY_HOST:-gw.${PUBLIC_IP//./-}.sslip.io}"
}

# Same measurement as host.sh and the enclave: PCR16 = SHA-384(48 zero bytes || SHA-384(config)).
measure_config() {
  { head -c 48 /dev/zero; printf '%s' "$1" | openssl dgst -sha384 -binary; } |
    openssl dgst -sha384 -r | cut -d' ' -f1
}

read_build_info() {
  aws s3 cp "s3://$BUCKET/$BUILD_INFO_KEY" - 2>/dev/null || echo '{}'
}

wait_for_ssm() {
  log "Waiting for the host to register with SSM"
  for _ in $(seq 1 60); do
    local status
    status=$(aws ssm describe-instance-information \
      --filters "Key=InstanceIds,Values=$INSTANCE_ID" \
      --query 'InstanceInformationList[0].PingStatus' --output text 2>/dev/null || true)
    [ "$status" = "Online" ] && return 0
    sleep 10
  done
  fail "The host never came online in SSM"
  return 1
}

host_environment() {
  jq -cn --arg bucket "$BUCKET" --arg key "$KEY_ARN" --arg ip "$PUBLIC_IP" --arg region "$AWS_REGION" \
    --arg table "$KEYS_TABLE" --arg controlPlane "$CONTROL_PLANE_URL" \
    --arg commit "${RELEASE_COMMIT:-}" --arg gatewayHost "$GATEWAY_HOST" --arg pinnedPCR0 "${PINNED_PCR0:-}" \
    --arg pinnedPCR16 "${PINNED_PCR16:-}" --arg vaultTable "$VAULT_TABLE" \
    --arg windowOrigin "${FIDUCY_WINDOW_ORIGIN:-}" '
    "export AWS_REGION=\($region) FIDUCY_BUCKET=\($bucket) FIDUCY_KMS_KEY_ID=\($key) " +
    "FIDUCY_PUBLIC_IP=\($ip) FIDUCY_KEYS_TABLE=\($table) FIDUCY_CONTROL_PLANE_URL=\($controlPlane) " +
    "FIDUCY_RELEASE_COMMIT=\($commit) FIDUCY_PINNED_PCR0=\($pinnedPCR0) " +
    "FIDUCY_PINNED_PCR16=\($pinnedPCR16) FIDUCY_GATEWAY_HOST=\($gatewayHost) " +
    "FIDUCY_VAULT_TABLE=\($vaultTable) FIDUCY_WINDOW_ORIGIN=\($windowOrigin)"'
}

host_commands() {
  local step="$1"
  if [ "$step" = "build" ]; then
    jq -cn --argjson environment "$(host_environment)" --arg bucket "$BUCKET" '[
      "set -euo pipefail", $environment,
      "rm -rf /opt/fiducy/release && mkdir -p /opt/fiducy/release",
      "aws s3 cp --quiet s3://\($bucket)/release.tar.gz /tmp/fiducy-release.tar.gz",
      "tar -xzf /tmp/fiducy-release.tar.gz -C /opt/fiducy/release",
      "bash /opt/fiducy/release/infra/aws/parent/host.sh build"
    ]'
    return 0
  fi
  jq -cn --argjson environment "$(host_environment)" --arg step "$step" '[
    "set -euo pipefail", $environment,
    "bash /opt/fiducy/release/infra/aws/parent/host.sh \($step)"
  ]'
}

run_on_host() {
  local step="$1"
  local commands
  commands=$(host_commands "$step")

  log "Running host step: $step"
  local command_id
  command_id=$(aws ssm send-command --instance-ids "$INSTANCE_ID" --document-name AWS-RunShellScript \
    --timeout-seconds 600 --comment "fiducy $step" \
    --output-s3-bucket-name "$BUCKET" --output-s3-key-prefix "ssm-logs" \
    --parameters "{\"commands\":$commands,\"executionTimeout\":[\"3600\"]}" \
    --query Command.CommandId --output text)

  local status="InProgress"
  while [ "$status" = "InProgress" ] || [ "$status" = "Pending" ] || [ "$status" = "Delayed" ]; do
    sleep 15
    status=$(aws ssm get-command-invocation --command-id "$command_id" --instance-id "$INSTANCE_ID" \
      --query Status --output text 2>/dev/null || echo Pending)
  done

  aws ssm get-command-invocation --command-id "$command_id" --instance-id "$INSTANCE_ID" \
    --query StandardOutputContent --output text | tail -n 60 | host_lines
  if [ "$status" != "Success" ]; then
    fail "Host step $step ended with $status. Last error output:"
    aws ssm get-command-invocation --command-id "$command_id" --instance-id "$INSTANCE_ID" \
      --query StandardErrorContent --output text | tail -n 80
    return 1
  fi
}

check_endpoint() {
  local url="$1"
  for _ in $(seq 1 40); do
    if curl -fsS --max-time 10 -o /dev/null "$url"; then
      success "OK $url"
      return 0
    fi
    sleep 6
  done
  fail "Not reachable: $url"
  return 1
}

check_gateway() {
  check_endpoint "https://${GATEWAY_HOST}/health"
  check_endpoint "https://${GATEWAY_HOST}/attestation"
}
