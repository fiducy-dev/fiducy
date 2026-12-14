import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { evaluate, parseTemplate } from './cloudformation';
import { renderPolicyTemplate } from './terraform';

import type { EvaluationContext, KeysTableProperties } from './types';

const infraDirectory = join(import.meta.dir, '..');

export const moduleDirectory = join(infraDirectory, 'terraform', 'key');
export const accountID = '111122223333';
export const region = 'us-east-1';
export const gatewayStackName = 'fiducy-prototype';
export const custodianRoleUniqueID = 'AROAEXAMPLEUNIQUEID';
export const custodianUserArns = [`arn:aws:iam::${accountID}:user/first-custodian`];
export const alertTopicArn = `arn:aws:sns:${region}:${accountID}:${gatewayStackName}-alerts`;
export const auditBucketName = `${gatewayStackName}-audit-abc123`;

export const alertEmail = 'alerts@fiducy.example';

export const publicAccessFlags = [
  ['BlockPublicAcls', 'block_public_acls'],
  ['BlockPublicPolicy', 'block_public_policy'],
  ['IgnorePublicAcls', 'ignore_public_acls'],
  ['RestrictPublicBuckets', 'restrict_public_buckets']
] as const;

const enclaveImageSha384 = 'c7b1a9';
const enclaveConfigSha384 = 'f04e22';

export const stackTemplate = parseTemplate(
  readFileSync(join(infraDirectory, 'aws', 'key.yaml'), 'utf8')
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

export const buildContext = (sendAlerts: boolean): EvaluationContext => ({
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

export const readStackProperty = (
  resource: string,
  path: string[],
  sendAlerts: boolean
): unknown => {
  const properties = stackTemplate.Resources[resource]?.Properties;
  if (properties === undefined) {
    throw new Error(`infra/aws/key.yaml has no resource ${resource}`);
  }
  const document = path.reduce<unknown>(
    (node, key) => (node as Record<string, unknown>)[key],
    properties
  );
  return evaluate(document, buildContext(sendAlerts), stackTemplate.Conditions);
};

export const readKeysTableProperties = (): KeysTableProperties => {
  const properties = stackTemplate.Resources.KeysTable?.Properties;
  if (properties === undefined) {
    throw new Error('infra/aws/key.yaml has no KeysTable');
  }
  return properties as unknown as KeysTableProperties;
};

export const onlyEntry = <Entry>(entries: Entry[], label: string): Entry => {
  const [entry] = entries;
  if (entries.length !== 1 || entry === undefined) {
    throw new Error(`Expected one ${label} in infra/aws/key.yaml, found ${entries.length}`);
  }
  return entry;
};
