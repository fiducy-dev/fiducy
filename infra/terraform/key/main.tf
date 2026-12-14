data "aws_caller_identity" "current" {}

data "aws_region" "current" {}

locals {
  key_custodian_role_name = "${var.gateway_stack_name}-key-custodian"
  audit_trail_name        = "${var.gateway_stack_name}-audit"
  send_alerts             = var.alert_email != ""
  create_audit_trail      = var.alert_email != "" && var.create_audit_trail

  deployment = {
    account_id         = data.aws_caller_identity.current.account_id
    region             = data.aws_region.current.region
    gateway_stack_name = var.gateway_stack_name
  }
}

resource "aws_iam_role" "key_custodian" {
  name                 = local.key_custodian_role_name
  description          = "Pins the enclave image hash the KMS key trusts. Assume with MFA"
  max_session_duration = 3600

  assume_role_policy = templatefile("${path.module}/policies/custodian-trust.json.tftpl", {
    key_custodian_user_arns = jsonencode(var.key_custodian_user_arns)
  })
}

resource "aws_iam_role_policy" "key_custodian" {
  name   = "fiducy-key-custodian"
  role   = aws_iam_role.key_custodian.id
  policy = templatefile("${path.module}/policies/custodian.json.tftpl", local.deployment)
}

resource "aws_iam_role_policy" "key_custodian_alerts" {
  count = local.send_alerts ? 1 : 0

  name = "fiducy-key-custodian-alerts"
  role = aws_iam_role.key_custodian.id

  policy = templatefile("${path.module}/policies/custodian-alerts.json.tftpl", {
    alert_topic_arn = aws_sns_topic.alerts[0].arn
  })
}

resource "aws_kms_key" "wrapping" {
  description                        = "Wraps share B of every stored API key. Decrypt only works inside the enclave"
  deletion_window_in_days            = 7
  bypass_policy_lockout_safety_check = true

  policy = templatefile("${path.module}/policies/key.json.tftpl", merge(local.deployment, {
    custodian_role_unique_id = aws_iam_role.key_custodian.unique_id
    enclave_image_sha384     = var.enclave_image_sha384
    enclave_config_sha384    = var.enclave_config_sha384
  }))

  tags = {
    fiducy-stack = var.gateway_stack_name
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_dynamodb_table" "keys" {
  name                        = "${var.gateway_stack_name}-keys"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "keyID"
  deletion_protection_enabled = true

  attribute {
    name = "keyID"
    type = "S"
  }

  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }

  server_side_encryption {
    enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket" "audit" {
  count = local.create_audit_trail ? 1 : 0

  bucket_prefix = "${var.gateway_stack_name}-audit-"

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "audit" {
  count = local.create_audit_trail ? 1 : 0

  bucket = aws_s3_bucket.audit[0].id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_public_access_block" "audit" {
  count = local.create_audit_trail ? 1 : 0

  bucket                  = aws_s3_bucket.audit[0].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "audit" {
  count = local.create_audit_trail ? 1 : 0

  bucket = aws_s3_bucket.audit[0].id

  rule {
    id     = "expire-old-logs"
    status = "Enabled"

    filter {}

    expiration {
      days = 90
    }
  }
}

resource "aws_s3_bucket_policy" "audit" {
  count = local.create_audit_trail ? 1 : 0

  bucket = aws_s3_bucket.audit[0].id

  policy = templatefile("${path.module}/policies/audit-bucket.json.tftpl", merge(local.deployment, {
    audit_bucket_arn = aws_s3_bucket.audit[0].arn
  }))

  depends_on = [aws_s3_bucket_lifecycle_configuration.audit]
}

resource "aws_cloudtrail" "audit" {
  count = local.create_audit_trail ? 1 : 0

  name                          = local.audit_trail_name
  s3_bucket_name                = aws_s3_bucket.audit[0].id
  enable_logging                = true
  is_multi_region_trail         = true
  include_global_service_events = true
  enable_log_file_validation    = true

  depends_on = [aws_s3_bucket_policy.audit]
}

resource "aws_sns_topic" "alerts" {
  count = local.send_alerts ? 1 : 0

  name         = "${var.gateway_stack_name}-alerts"
  display_name = "Fiducy gateway alerts"

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_sns_topic_subscription" "alert_email" {
  count = local.send_alerts ? 1 : 0

  topic_arn = aws_sns_topic.alerts[0].arn
  protocol  = "email"
  endpoint  = var.alert_email
}

resource "aws_sns_topic_policy" "alerts" {
  count = local.send_alerts ? 1 : 0

  arn = aws_sns_topic.alerts[0].arn

  policy = templatefile("${path.module}/policies/alert-topic.json.tftpl", merge(local.deployment, {
    alert_topic_arn          = aws_sns_topic.alerts[0].arn
    custodian_role_unique_id = aws_iam_role.key_custodian.unique_id
  }))

  depends_on = [aws_sns_topic_subscription.alert_email]
}
