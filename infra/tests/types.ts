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
  UpdateReplacePolicy?: string;
  DependsOn?: unknown;
  Properties: Record<string, unknown>;
}

export interface GatewayOptions {
  sendAlerts?: boolean;
  deployFromGitHub?: boolean;
}

export interface EvaluationContext {
  parameters: Record<string, string | string[]>;
  pseudoParameters: Record<string, string>;
  resourceReferences: Record<string, string>;
  resourceAttributes: Record<string, string>;
}

export interface PolicyStatement {
  sid: string;
  effect: string;
  principal: unknown;
  actions: string[];
  resources: string[];
  condition: unknown;
}

export interface NormalizedStatement {
  sid: string;
  effect: string;
  principal: string;
  actions: string[];
  resources: string[];
  condition: string;
}

export interface PolicyAllowance {
  actions: string[];
  resources: string[];
  condition?: unknown;
}

export interface InlinePolicyExpectation {
  resource: string;
  policyName: string;
  path: string[];
  allowances: PolicyAllowance[];
}

export interface AlertRuleScope {
  path: string[];
  value: unknown;
}

export interface AlertRuleExpectation {
  resource: string;
  watches: string;
  sources: string[];
  events: string[];
  scopes: AlertRuleScope[];
}
