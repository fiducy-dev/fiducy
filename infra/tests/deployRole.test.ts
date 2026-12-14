import { describe, expect, it } from 'bun:test';

import { readDenials, readStatements } from './policy';

import { gitHubRepository, oidcProviderArn, onlyEntry } from './fixtures';
import { readGatewayProperty } from './fixtures';

const trustPolicy = readGatewayProperty('DeployerRole', ['AssumeRolePolicyDocument'], true);
const deployPolicy = readGatewayProperty('DeployerRole', ['Policies', '0', 'PolicyDocument'], true);

const refusedActions = [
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
  for (const action of refusedActions) {
    it(`refuses ${action} on every resource, whatever else the role is granted`, () => {
      const statement = onlyEntry(readDenials(deployPolicy, action), `statement denying ${action}`);

      expect(statement.resources).toEqual(['*']);
      expect(statement.condition).toBeUndefined();
    });
  }

  it('refuses these actions and no others', () => {
    const refused = readStatements(deployPolicy)
      .filter((statement) => statement.effect === 'Deny')
      .flatMap((statement) => statement.actions)
      .sort();

    expect(refused).toEqual([...refusedActions].sort());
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
