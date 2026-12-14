import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { evaluate, parseTemplate } from './cloudformation';
import { renderPolicyTemplate } from './terraform';
import { isRecord } from './values';

import type { CloudFormationTemplate, EvaluationContext, GatewayOptions } from './types';

const infraDirectory = join(import.meta.dir, '..');

export const moduleDirectory = join(infraDirectory, 'terraform', 'key');
export const accountID = '111122223333';
export const region = 'us-east-1';
export const gatewayStackName = 'fiducy-prototype';
export const custodianRoleUniqueID = 'AROAEXAMPLEUNIQUEID';
const custodianUserArns = [`arn:aws:iam::${accountID}:user/first-custodian`];
export const alertTopicArn = `arn:aws:sns:${region}:${accountID}:${gatewayStackName}-alerts`;
const auditBucketName = `${gatewayStackName}-audit-abc123`;

export const alertEmail = 'alerts@fiducy.example';

export const stackArnPrefix = (suffix: string): string =>
  `arn:aws:cloudformation:${region}:${accountID}:stack/${gatewayStackName}${suffix}/`;

export const publicAccessFlags = [
  ['BlockPublicAcls', 'block_public_acls'],
  ['BlockPublicPolicy', 'block_public_policy'],
  ['IgnorePublicAcls', 'ignore_public_acls'],
  ['RestrictPublicBuckets', 'restrict_public_buckets']
] as const;

export const enclaveImageSha384 = 'c7b1a9';
export const enclaveConfigSha384 = 'f04e22';

export const keyArn = `arn:aws:kms:${region}:${accountID}:key/8a1f0c7e`;
export const keysTableName = `${gatewayStackName}-keys`;
export const gitHubRepository = 'fiducy-dev/fiducy';
export const deployerRoleName = `${gatewayStackName}-deployer`;
export const hostRoleName = `${gatewayStackName}-host`;
export const hostInstanceID = 'i-0abcdef1234567890';
const deployBucketName = `${gatewayStackName}-deploy-abc123`;
export const deployBucketArn = `arn:aws:s3:::${deployBucketName}`;
export const oidcProviderArn = `arn:aws:iam::${accountID}:oidc-provider/token.actions.githubusercontent.com`;

export const keyTemplate = parseTemplate(
  readFileSync(join(infraDirectory, 'aws', 'key.yaml'), 'utf8')
);

export const gatewayTemplate = parseTemplate(
  readFileSync(join(infraDirectory, 'aws', 'stack.yaml'), 'utf8')
);

export const mainConfiguration = readFileSync(join(moduleDirectory, 'main.tf'), 'utf8');

export const policyTemplateFiles = [
  'alert-topic.json.tftpl',
  'audit-bucket.json.tftpl',
  'custodian-alerts.json.tftpl',
  'custodian-trust.json.tftpl',
  'custodian.json.tftpl',
  'key.json.tftpl'
];

export const buildKeyContext = (sendAlerts: boolean): EvaluationContext => ({
  parameters: {
    GatewayStackName: gatewayStackName,
    EnclaveImageSha384: enclaveImageSha384,
    EnclaveConfigSha384: enclaveConfigSha384,
    KeyCustodianUserArns: custodianUserArns,
    AlertEmail: sendAlerts ? alertEmail : '',
    CreateAuditTrail: 'true'
  },
  pseudoParameters: {
    'AWS::AccountId': accountID,
    'AWS::Region': region,
    'AWS::StackName': `${gatewayStackName}-key`
  },
  resourceReferences: {
    AlertTopic: alertTopicArn,
    AuditBucket: auditBucketName
  },
  resourceAttributes: {
    'KeyCustodianRole.RoleId': custodianRoleUniqueID,
    'AuditBucket.Arn': `arn:aws:s3:::${auditBucketName}`
  }
});

export const buildGatewayContext = ({
  sendAlerts = true,
  deployFromGitHub = true
}: GatewayOptions = {}): EvaluationContext => ({
  parameters: {
    AmiId: 'ami-0ec3a4c0bc5f2e1d7',
    InstanceType: 'm5.xlarge',
    KeyArn: keyArn,
    GitHubRepository: gitHubRepository,
    GitHubOIDCProviderArn: '',
    EnableGitHubDeploy: deployFromGitHub ? 'true' : 'false',
    KeysTableName: keysTableName,
    AlertTopicArn: sendAlerts ? alertTopicArn : ''
  },
  pseudoParameters: {
    'AWS::AccountId': accountID,
    'AWS::Region': region,
    'AWS::StackName': gatewayStackName
  },
  resourceReferences: {
    DeployBucket: deployBucketName,
    DeployerRole: deployerRoleName,
    GitHubOIDCProvider: oidcProviderArn,
    Host: hostInstanceID,
    HostRole: hostRoleName
  },
  resourceAttributes: {
    'DeployBucket.Arn': deployBucketArn,
    'DeployerRole.Arn': `arn:aws:iam::${accountID}:role/${deployerRoleName}`,
    'HostSecurityGroup.GroupId': 'sg-0abcdef1234567890'
  }
});

const terraformValues = {
  account_id: accountID,
  region,
  gateway_stack_name: gatewayStackName,
  custodian_role_unique_id: custodianRoleUniqueID,
  enclave_image_sha384: enclaveImageSha384,
  enclave_config_sha384: enclaveConfigSha384,
  key_custodian_user_arns: JSON.stringify(custodianUserArns),
  alert_topic_arn: alertTopicArn,
  audit_bucket_arn: `arn:aws:s3:::${auditBucketName}`
};

export const readModulePolicy = (file: string): unknown =>
  renderPolicyTemplate(
    readFileSync(join(moduleDirectory, 'policies', file), 'utf8'),
    terraformValues
  );

const readChild = (node: unknown, key: string): unknown => {
  if (Array.isArray(node)) {
    return node[Number(key)];
  }
  return isRecord(node) ? node[key] : undefined;
};

const readProperty = (
  template: CloudFormationTemplate,
  file: string,
  context: EvaluationContext,
  resource: string,
  path: string[]
): unknown => {
  const properties = template.Resources[resource]?.Properties;
  if (properties === undefined) {
    throw new Error(`${file} has no resource ${resource}`);
  }
  const document = path.reduce<unknown>(readChild, properties);
  return evaluate(document, context, template.Conditions);
};

export const readKeyProperty = (resource: string, path: string[], sendAlerts: boolean): unknown =>
  readProperty(keyTemplate, 'infra/aws/key.yaml', buildKeyContext(sendAlerts), resource, path);

export const readGatewayProperty = (
  resource: string,
  path: string[],
  options: GatewayOptions = {}
): unknown =>
  readProperty(
    gatewayTemplate,
    'infra/aws/stack.yaml',
    buildGatewayContext(options),
    resource,
    path
  );
