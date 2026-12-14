import { describe, expect, it } from 'bun:test';

import { readDeniedActions, readSingleDenial, readStatements } from './policy';

import { onlyEntry } from './values';

import { gitHubRepository, oidcProviderArn, readGatewayProperty } from './fixtures';

const trustPolicy = readGatewayProperty('DeployerRole', ['AssumeRolePolicyDocument']);
const deployPolicy = readGatewayProperty('DeployerRole', ['Policies', '0', 'PolicyDocument']);

const deniedActions = [
  'kms:PutKeyPolicy',
  'kms:ScheduleKeyDeletion',
  'kms:DisableKey',
  'kms:CreateGrant',
  'kms:Decrypt',
  'iam:*',
  'sts:AssumeRole',
  'cloudformation:DeleteStack',
  'ec2:TerminateInstances'
];

describe('the deploy role in infra/aws/stack.yaml', () => {
  for (const action of deniedActions) {
    it(`refuses ${action} on every resource, whatever else the role is granted`, () => {
      const statement = readSingleDenial(deployPolicy, action);

      expect(statement.resources).toEqual(['*']);
      expect(statement.condition).toBeUndefined();
    });
  }

  it('refuses these actions and no others', () => {
    expect(readDeniedActions(deployPolicy)).toEqual([...deniedActions].sort());
  });

  it('is assumed only by a GitHub job running in the production environment', () => {
    const statement = onlyEntry(readStatements(trustPolicy), 'trust statement');

    expect(statement.effect).toBe('Allow');
    expect(statement.actions).toEqual(['sts:AssumeRoleWithWebIdentity']);
    expect(statement.principal).toEqual({ Federated: oidcProviderArn });
    expect(statement.condition).toEqual({
      StringEquals: {
        'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
        'token.actions.githubusercontent.com:sub': `repo:${gitHubRepository}:environment:aws-production`
      }
    });
  });
});
