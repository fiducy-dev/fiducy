import { describe, expect, it } from 'bun:test';

import { readAllowances, readTrustStatement } from './policy';

import { accountID, deployBucketArn, gatewayStackName } from './fixtures';
import { gatewayTemplate, hostInstanceID, hostRoleName } from './fixtures';
import { keyArn, keysTableName, readGatewayProperty } from './fixtures';
import { region, stackArnPrefix } from './fixtures';

import type { InlinePolicyExpectation, PolicyAllowance, PolicyStatement } from './types';

const ssmParameterArn = (name: string) => `arn:aws:ssm:${region}:${accountID}:parameter/${name}`;

const sendCommandResources = [
  `arn:aws:ec2:${region}:${accountID}:instance/${hostInstanceID}`,
  `arn:aws:ssm:${region}::document/AWS-RunShellScript`
];

const commandStatusActions = ['ssm:GetCommandInvocation', 'ssm:DescribeInstanceInformation'];

const hostAllowances: PolicyAllowance[] = [
  { actions: ['s3:GetObject', 's3:PutObject'], resources: [`${deployBucketArn}/*`] },
  { actions: ['kms:Encrypt', 'kms:Decrypt', 'kms:DescribeKey'], resources: [keyArn] },
  {
    actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem', 'dynamodb:UpdateItem'],
    resources: [`arn:aws:dynamodb:${region}:${accountID}:table/${keysTableName}`]
  },
  { actions: ['ssm:GetParameter'], resources: [ssmParameterArn('fiducy/*')] },
  { actions: ['ssm:PutParameter'], resources: [ssmParameterArn('fiducy/enclave-config')] },
  {
    actions: ['kms:Decrypt'],
    resources: ['*'],
    condition: { StringEquals: { 'kms:ViaService': `ssm.${region}.amazonaws.com` } }
  }
];

const deployerAllowances: PolicyAllowance[] = [
  {
    actions: [
      'cloudformation:DescribeStacks',
      'cloudformation:DescribeStackEvents',
      'cloudformation:DescribeChangeSet',
      'cloudformation:CreateChangeSet',
      'cloudformation:ExecuteChangeSet',
      'cloudformation:GetTemplate',
      'cloudformation:GetTemplateSummary'
    ],
    resources: [`${stackArnPrefix('')}*`]
  },
  { actions: ['cloudformation:DescribeStacks'], resources: [`${stackArnPrefix('-key')}*`] },
  { actions: ['cloudformation:GetTemplateSummary'], resources: ['*'] },
  { actions: ['s3:GetObject', 's3:PutObject'], resources: [`${deployBucketArn}/*`] },
  {
    actions: ['ssm:GetParameter', 'ssm:PutParameter'],
    resources: [ssmParameterArn('fiducy/gateway-token')]
  },
  { actions: ['ssm:SendCommand'], resources: sendCommandResources },
  { actions: commandStatusActions, resources: ['*'] }
];

const keyCustodianAllowances: PolicyAllowance[] = [
  { actions: ['s3:GetObject'], resources: [`${deployBucketArn}/*`] },
  { actions: ['ssm:SendCommand'], resources: sendCommandResources },
  { actions: commandStatusActions, resources: ['*'] }
];

const inlinePolicies: InlinePolicyExpectation[] = [
  {
    resource: 'HostRole',
    policyName: 'fiducy-host',
    path: ['Policies', '0'],
    allowances: hostAllowances
  },
  {
    resource: 'DeployerRole',
    policyName: 'fiducy-deployer',
    path: ['Policies', '0'],
    allowances: deployerAllowances
  },
  {
    resource: 'KeyCustodianHostAccess',
    policyName: 'fiducy-key-custodian-host',
    path: [],
    allowances: keyCustodianAllowances
  }
];

const iamResources = [
  ['DeployerRole', 'AWS::IAM::Role', 'GitHubDeploy'],
  ['GitHubOIDCProvider', 'AWS::IAM::OIDCProvider', 'CreateGitHubOIDCProvider'],
  ['HostProfile', 'AWS::IAM::InstanceProfile', undefined],
  ['HostRole', 'AWS::IAM::Role', undefined],
  ['KeyCustodianHostAccess', 'AWS::IAM::RolePolicy', undefined]
];

const toAllowStatement = ({ actions, resources, condition }: PolicyAllowance): PolicyStatement => ({
  sid: '',
  effect: 'Allow',
  principal: undefined,
  actions: [...actions].sort(),
  resources: [...resources].sort(),
  condition
});

const attachedPolicies = [
  {
    resource: 'HostRole',
    managedPolicies: ['arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore'],
    inlinePolicyCount: 1
  },
  { resource: 'DeployerRole', managedPolicies: [], inlinePolicyCount: 1 }
];

const sortKey = (statement: PolicyStatement) =>
  [...statement.actions, ...statement.resources].join(' ');

const byActionsAndResources = (left: PolicyStatement, right: PolicyStatement) =>
  sortKey(left).localeCompare(sortKey(right));

describe('the roles in infra/aws/stack.yaml', () => {
  it('declares these IAM resources and no others', () => {
    const declared = Object.entries(gatewayTemplate.Resources)
      .filter(([, resource]) => resource.Type.startsWith('AWS::IAM::'))
      .map(([name, resource]) => [name, resource.Type, resource.Condition]);

    expect(declared.sort()).toEqual(iamResources);
  });

  it('names each inline policy the way the template names it', () => {
    for (const policy of inlinePolicies) {
      const name = readGatewayProperty(policy.resource, [...policy.path, 'PolicyName']);

      expect(name).toBe(policy.policyName);
    }
  });

  it('gives the key custodian role, and no other role, the host access policy', () => {
    expect(readGatewayProperty('KeyCustodianHostAccess', ['RoleName'])).toBe(
      `${gatewayStackName}-key-custodian`
    );
  });

  it('attaches these managed and inline policies to the roles, and no others', () => {
    for (const role of attachedPolicies) {
      const managed = readGatewayProperty(role.resource, ['ManagedPolicyArns']) ?? [];
      const inline = readGatewayProperty(role.resource, ['Policies']);

      expect(managed).toEqual(role.managedPolicies);
      expect(inline).toHaveLength(role.inlinePolicyCount);
    }
  });

  it('lets the EC2 service assume the host role and nobody else', () => {
    const trust = readGatewayProperty('HostRole', ['AssumeRolePolicyDocument']);
    const statement = readTrustStatement(trust);

    expect(statement.effect).toBe('Allow');
    expect(statement.actions).toEqual(['sts:AssumeRole']);
    expect(statement.principal).toEqual({ Service: 'ec2.amazonaws.com' });
    expect(statement.condition).toBeUndefined();
  });

  it('puts the host role, and only the host role, in the host instance profile', () => {
    expect(readGatewayProperty('HostProfile', ['Roles'])).toEqual([hostRoleName]);
  });

  for (const policy of inlinePolicies) {
    it(`allows ${policy.policyName} exactly these actions on exactly these resources`, () => {
      const document = readGatewayProperty(policy.resource, [...policy.path, 'PolicyDocument']);
      const allowed = readAllowances(document).sort(byActionsAndResources);

      expect(allowed).toEqual(policy.allowances.map(toAllowStatement).sort(byActionsAndResources));
    });
  }
});
