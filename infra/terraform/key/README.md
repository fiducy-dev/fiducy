# Fiducy key module

Creates the same resources as the CloudFormation key stack `infra/aws/key.yaml`: the KMS key that
wraps stored API keys, the key custodian role that decides which enclave the key trusts, the table
of sealed records, and the alert topic and audit trail that watch them.

Use it when your team manages infrastructure in Terraform. The gateway stack `infra/aws/stack.yaml`
has no module yet, so deploy that part with CloudFormation and pass this module's outputs to it.

```hcl
module "fiducy_key" {
  source = "github.com/fiducy-dev/fiducy//infra/terraform/key"

  gateway_stack_name      = "fiducy-prototype"
  key_custodian_user_arns = ["arn:aws:iam::111122223333:user/first-custodian"]
  alert_email             = "alerts@example.com"
}
```

Then create the gateway stack with `module.fiducy_key.key_arn`, `module.fiducy_key.keys_table_name`
and `module.fiducy_key.alert_topic_arn` as its `KeyArn`, `KeysTableName` and `AlertTopicArn`
parameters.

## Trusting a new enclave build

`enclave_image_sha384` and `enclave_config_sha384` are the hashes the key policy allows
`kms:Decrypt` for. They default to `none`, which refuses every enclave. A key custodian assumes the
custodian role with MFA, sets both to the `PCR0` and `PCR16` a deploy printed, and applies. Nothing
else may change the key policy, including the credentials that created the module.

Read the hashes from the deploy output, not from the host, and check them against the commit you
reviewed. Applying this module with a hash you did not verify hands every stored key to whatever
image measures to it.

## Where it differs from the CloudFormation stack

- The CloudFormation grants in the custodian's inline policy are gone. A Terraform user never runs
  a change set. Everything the custodian needs to change the key is still there.
- The alert rights are a second inline policy, `fiducy-key-custodian-alerts`, created only when
  `alert_email` is set. CloudFormation holds the same statement inside one policy behind `Fn::If`.
- The table is named `<gateway_stack_name>-keys`. CloudFormation lets the stack name it.
- `create_audit_trail` is a real boolean. CloudFormation takes the strings `true` and `false`.
- `lifecycle { prevent_destroy = true }` stands in for `DeletionPolicy: Retain` on the key, the
  table, the log bucket and the alert topic.

## Gaps this module copies on purpose

The CloudFormation stack has two known gaps. This module reproduces them rather than fixing one
side only.

- The audit log bucket keeps versions and expires only the current one after 90 days, so an expired
  log file becomes an old version and stays. Fixing it belongs in both files at once.
- Alert emails cannot be changed by rerunning `infra/aws/deploy.sh`, because that script passes the
  address only on the first create. Terraform has no such gap: `terraform apply` always sends
  `alert_email`.

## The parity check

`infra/tests/terraformParity.test.ts` reads `infra/aws/key.yaml` and the JSON policy templates in
`policies/`, renders both against the same fixed account, region and hashes, and asserts the KMS
key policy statements, the custodian's permissions, the audit bucket and topic policies, the table
key and the TTL match. It runs with `bun test`. Change one side without the other and it fails.

`.github/workflows/terraform.yml` runs `terraform fmt -check` and `terraform validate` with
`-backend=false`. Neither reaches an AWS account and neither needs credentials.
