# Fiducy key module

Creates the same resources as the CloudFormation key stack `infra/aws/key.yaml`: the KMS key that
wraps stored API keys, the key custodian role that decides which enclave the key trusts, the table
of sealed records, and the alert topic and audit trail that watch them.

Use it when your team manages infrastructure in Terraform. The gateway stack `infra/aws/stack.yaml`
has no module yet, so create that part from the template yourself and pass this module's outputs
to it. `infra/aws/deploy.sh` does not know about this module: run before the gateway stack exists,
it creates its own CloudFormation key stack, whose custodian role has the same name as this
module's and fails.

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
parameters. It also needs `AmiId`, which `deploy.sh` normally reads from Parameter Store.

## Trusting a new enclave build

`enclave_image_sha384` and `enclave_config_sha384` are the hashes the key policy allows
`kms:Decrypt` for. They default to `none`, which refuses every enclave. A key custodian assumes the
custodian role with MFA, sets both to the `PCR0` and `PCR16` a deploy printed, and applies the key
alone:

```bash
terraform apply -refresh=false -target=module.fiducy_key.aws_kms_key.wrapping
```

The custodian role holds `kms:PutKeyPolicy` on keys tagged with this deployment and `iam:GetRole`
on its own role, and nothing else, so a full apply fails during the refresh. That matches the
CloudFormation custodian, which can read and change the key stack and nothing beyond it.

This writes the key policy. `pin.sh` republishes the enclave config to Parameter Store and restarts
the enclave on the host as well, and this does not, so restart the enclave there afterwards. Until
then the host runs an image the key refuses and the gateway cannot open any stored key.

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
  address only on the first create. Changing `alert_email` here replaces the subscription, and the
  topic policy refuses `sns:Subscribe` from anyone but the custodian role and the account root
  user, so change the address as the custodian.

## The parity check

`infra/tests/terraformPolicyParity.test.ts` and `infra/tests/terraformResourceParity.test.ts` read
`infra/aws/key.yaml` and the JSON policy templates in `policies/`, render both against the same
fixed account, region and hashes, and assert the KMS key policy statements, the custodian's
permissions, the audit bucket and topic policies, the table key and TTL, the log retention and the
alert subscription all match. They run with `bun test`. Change one side without the other and they
fail.

They do not read the Terraform provider schema, so they cannot catch a wrong attribute name. The
workflow below catches that.

`.github/workflows/terraform.yml` runs `terraform fmt -check` and `terraform validate` with
`-backend=false`. Neither reaches an AWS account and neither needs credentials.
