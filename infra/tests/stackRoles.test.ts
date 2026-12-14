import { describe, expect, it } from 'bun:test';

import { readAllowances, readStatements } from './policy';

import { onlyEntry } from './values';

import { accountID, deployBucketArn, gatewayTemplate } from './fixtures';
import { hostInstanceID, hostRoleName, keyArn } from './fixtures';
import { keysTableName, readGatewayProperty, region } from './fixtures';
import { stackArnPrefix } from './fixtures';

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

const byActions = (left: PolicyStatement, right: PolicyStatement) =>
  left.actions.join(' ').localeCompare(right.actions.join(' '));

describe('the roles in infra/aws/stack.yaml', () => {
  it('declares these IAM resources and no others', () => {
    const declared = Object.entries(gatewayTemplate.Resources)
      .filter(([, resource]) => resource.Type.startsWith('AWS::IAM::'))
      .map(([name, resource]) => [name, resource.Type, resource.Condition]);

    expect(declared.sort()).toEqual(iamResources);
  });

  it('gives each role one inline policy, under the name the template uses', () => {
    for (const policy of inlinePolicies) {
      const name = readGatewayProperty(policy.resource, [...policy.path, 'PolicyName']);

      expect(name).toBe(policy.policyName);
    }

    expect(readGatewayProperty('HostRole', ['Policies'])).toHaveLength(1);
    expect(readGatewayProperty('DeployerRole', ['Policies'])).toHaveLength(1);
  });

  it('lets the EC2 service assume the host role and nobody else', () => {
    const trust = readGatewayProperty('HostRole', ['AssumeRolePolicyDocument']);
    const statement = onlyEntry(readStatements(trust), 'host trust statement');

    expect(statement.effect).toBe('Allow');
    expect(statement.actions).toEqual(['sts:AssumeRole']);
    expect(statement.principal).toEqual({ Service: 'ec2.amazonaws.com' });
    expect(statement.condition).toBeUndefined();
  });

  it('attaches one managed policy to the host role, for the SSM agent', () => {
    expect(readGatewayProperty('HostRole', ['ManagedPolicyArns'])).toEqual([
      'arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore'
    ]);
  });

  it('puts the host role, and only the host role, in the host instance profile', () => {
    expect(readGatewayProperty('HostProfile', ['Roles'])).toEqual([hostRoleName]);
  });

  for (const policy of inlinePolicies) {
    it(`allows ${policy.policyName} exactly these actions on exactly these resources`, () => {
      const document = readGatewayProperty(policy.resource, [...policy.path, 'PolicyDocument']);
      const allowed = readAllowances(document).sort(byActions);

      expect(allowed).toEqual(policy.allowances.map(toAllowStatement).sort(byActions));
    });
  }
});
