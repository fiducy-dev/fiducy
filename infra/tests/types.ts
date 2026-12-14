export interface CloudFormationIntrinsic {
  intrinsic: string;
  argument: unknown;
}

export interface CloudFormationTemplate {
  Conditions: Record<string, unknown>;
  Resources: Record<string, CloudFormationResource>;
}

export interface CloudFormationResource {
  Type: string;
  Condition?: string;
  DeletionPolicy?: string;
  Properties: Record<string, unknown>;
}

export interface EvaluationContext {
  parameters: Record<string, string | string[]>;
  pseudoParameters: Record<string, string>;
  resourceReferences: Record<string, string>;
  resourceAttributes: Record<string, string>;
}

export interface PolicyDocument {
  Version: string;
  Statement: unknown;
}

export interface NormalizedStatement {
  sid: string;
  effect: string;
  principal: string;
  actions: string[];
  resources: string[];
  condition: string;
}

export interface KeyProperties {
  PendingWindowInDays: number;
  BypassPolicyLockoutSafetyCheck: boolean;
  Tags: { Key: string; Value: string }[];
}

export interface AuditBucketProperties {
  VersioningConfiguration: { Status: string };
  PublicAccessBlockConfiguration: Record<string, boolean>;
  LifecycleConfiguration: { Rules: { Id: string; Status: string; ExpirationInDays: number }[] };
}

export interface AlertTopicProperties {
  DisplayName: string;
  Subscription: { Protocol: string; Endpoint: string }[];
}

export interface KeysTableProperties {
  BillingMode: string;
  AttributeDefinitions: { AttributeName: string; AttributeType: string }[];
  KeySchema: { AttributeName: string; KeyType: string }[];
  DeletionProtectionEnabled: boolean;
  PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: boolean };
  SSESpecification: { SSEEnabled: boolean };
  TimeToLiveSpecification: { AttributeName: string; Enabled: boolean };
}
