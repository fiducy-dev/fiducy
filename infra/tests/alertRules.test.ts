import { describe, expect, it } from 'bun:test';

import { evaluateCondition } from './cloudformation';

import { accountID, alertTopicArn, buildGatewayContext } from './fixtures';
import { deployerRoleName } from './fixtures';
import { gatewayStackName, gatewayTemplate, hostRoleName } from './fixtures';
import { keyArn, keysTableName, readGatewayProperty } from './fixtures';
import { region } from './fixtures';

import type { AlertRuleExpectation } from './types';

const stackArnPrefix = (suffix: string) =>
  `arn:aws:cloudformation:${region}:${accountID}:stack/${gatewayStackName}${suffix}/`;

const alertRules: AlertRuleExpectation[] = [
  {
    resource: 'KeyChangeAlert',
    watches: 'someone changes what the wrapping key trusts, disables it or deletes it',
    sources: ['aws.kms'],
    events: [
      'PutKeyPolicy',
      'ScheduleKeyDeletion',
      'DisableKey',
      'CreateGrant',
      'UpdateKeyDescription'
    ],
    scopes: [{ path: ['resources', 'ARN'], value: [keyArn] }]
  },
  {
    resource: 'DecryptRefusedAlert',
    watches: 'the key refuses a Decrypt, so something other than the trusted enclave asked',
    sources: ['aws.kms'],
    events: ['Decrypt'],
    scopes: [
      { path: ['resources', 'ARN'], value: [keyArn] },
      { path: ['errorCode'], value: [{ exists: true }] }
    ]
  },
  {
    resource: 'RoleChangeAlert',
    watches: 'one of the stack roles is created, changed or deleted',
    sources: ['aws.iam'],
    events: [
      'CreateRole',
      'UpdateAssumeRolePolicy',
      'PutRolePolicy',
      'DeleteRolePolicy',
      'AttachRolePolicy',
      'DetachRolePolicy',
      'DeleteRole'
    ],
    scopes: [
      {
        path: ['requestParameters', 'roleName'],
        value: [`${gatewayStackName}-key-custodian`, deployerRoleName, hostRoleName]
      }
    ]
  },
  {
    resource: 'AlertTamperAlert',
    watches: 'someone stops the trail, the rules or the topic that carry these alerts',
    sources: ['aws.cloudtrail', 'aws.events', 'aws.sns'],
    events: [
      'StopLogging',
      'DeleteTrail',
      'UpdateTrail',
      'PutEventSelectors',
      'PutAdvancedEventSelectors',
      'DisableRule',
      'DeleteRule',
      'RemoveTargets',
      'PutRule',
      'Subscribe',
      'Unsubscribe',
      'SetSubscriptionAttributes',
      'DeleteTopic',
      'SetTopicAttributes'
    ],
    scopes: []
  },
  {
    resource: 'HostChangeAlert',
    watches: 'the gateway host is changed, stopped or given another instance profile',
    sources: ['aws.ec2'],
    events: [
      'AssociateIamInstanceProfile',
      'ReplaceIamInstanceProfileAssociation',
      'ModifyInstanceAttribute',
      'TerminateInstances',
      'StopInstances'
    ],
    scopes: []
  },
  {
    resource: 'TableChangeAlert',
    watches: 'the sealed records table is deleted, changed or loses its backups',
    sources: ['aws.dynamodb'],
    events: ['DeleteTable', 'UpdateTable', 'UpdateContinuousBackups'],
    scopes: [{ path: ['requestParameters', 'tableName'], value: [keysTableName] }]
  },
  {
    resource: 'StackChangeAlert',
    watches: 'the gateway stack or the key stack is updated or deleted',
    sources: ['aws.cloudformation'],
    events: ['ExecuteChangeSet', 'UpdateStack', 'DeleteStack'],
    scopes: [
      {
        path: ['requestParameters', 'stackName'],
        value: [
          gatewayStackName,
          `${gatewayStackName}-key`,
          { prefix: stackArnPrefix('') },
          { prefix: stackArnPrefix('-key') }
        ]
      }
    ]
  }
];

describe('the alert rules in infra/aws/stack.yaml', () => {
  it('watches these seven things, and only when an alert address is set', () => {
    const declared = Object.entries(gatewayTemplate.Resources)
      .filter(([, resource]) => resource.Type === 'AWS::Events::Rule')
      .map(([name, resource]) => [name, resource.Condition]);

    expect(declared.sort()).toEqual(alertRules.map((rule) => [rule.resource, 'SendAlerts']).sort());
  });

  it('switches the rules on when a topic is passed in and off when it is not', () => {
    const conditions = gatewayTemplate.Conditions;

    expect(evaluateCondition('SendAlerts', buildGatewayContext(), conditions)).toBe(true);
    expect(
      evaluateCondition('SendAlerts', buildGatewayContext({ sendAlerts: false }), conditions)
    ).toBe(false);
  });

  it('still watches the custodian role and the host role with no deploy from GitHub', () => {
    const roleNames = readGatewayProperty(
      'RoleChangeAlert',
      ['EventPattern', 'detail', 'requestParameters', 'roleName'],
      { deployFromGitHub: false }
    );

    expect(roleNames).toEqual([`${gatewayStackName}-key-custodian`, hostRoleName]);
  });

  for (const rule of alertRules) {
    it(`emails the alert topic when ${rule.watches}`, () => {
      const read = (path: string[]) => readGatewayProperty(rule.resource, path);

      expect(read(['EventPattern', 'source'])).toEqual(rule.sources);
      expect(read(['EventPattern', 'detail-type'])).toEqual(['AWS API Call via CloudTrail']);
      expect(read(['EventPattern', 'detail', 'eventName'])).toEqual(rule.events);
      expect(read(['Targets', '0', 'Arn'])).toBe(alertTopicArn);
      for (const scope of rule.scopes) {
        expect(read(['EventPattern', 'detail', ...scope.path])).toEqual(scope.value);
      }
    });
  }
});
