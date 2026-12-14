variable "gateway_stack_name" {
  type        = string
  description = "Name of the gateway deployment this key serves. Names the custodian role and tags the key"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,35}$", var.gateway_stack_name))
    error_message = "gateway_stack_name must start with a lowercase letter, hold only lowercase letters, digits and hyphens, and stay under 37 characters so the role name fits IAM and the bucket prefix fits S3."
  }
}

variable "enclave_image_sha384" {
  type        = string
  default     = "none"
  description = "PCR0 of the enclave image. Only an enclave with this hash can decrypt with the key. Changed only by a key custodian with MFA"
}

variable "enclave_config_sha384" {
  type        = string
  default     = "none"
  description = "PCR16 of the enclave, the measurement of the deployment config it read at boot. Only an enclave with this config can decrypt with the key"
}

variable "key_custodian_user_arns" {
  type        = list(string)
  description = "ARNs of the IAM users allowed to assume the key custodian role, each with MFA. Name people, not the whole account, so an IAM admin cannot hand themselves the role"

  validation {
    condition     = length(var.key_custodian_user_arns) > 0
    error_message = "Name at least one IAM user ARN, or nobody can ever change what the key trusts."
  }
}

variable "alert_email" {
  type        = string
  default     = ""
  description = "Where to send an email when someone touches the key policy, the roles, the host, the table or a stack, or when a Decrypt is refused. Empty turns the alerts off"
}

variable "create_audit_trail" {
  type        = bool
  default     = true
  description = "Create a CloudTrail trail so the alert rules receive API calls. Set to false when the account already has a trail that records management events"
}
