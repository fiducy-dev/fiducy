output "key_arn" {
  value       = aws_kms_key.wrapping.arn
  description = "ARN of the wrapping key. Pass it to the gateway stack as KeyArn"
}

output "keys_table_name" {
  value       = aws_dynamodb_table.keys.name
  description = "Name of the sealed records table. Pass it to the gateway stack as KeysTableName"
}

output "alert_topic_arn" {
  value       = one(aws_sns_topic.alerts[*].arn)
  description = "Add or remove alert emails here, as the key custodian. Null when alert_email is empty"
}

output "key_custodian_role_arn" {
  value       = aws_iam_role.key_custodian.arn
  description = "The role to assume, with MFA, before changing what the key trusts"
}
