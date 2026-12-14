import { describe, expect, it } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { evaluateCondition } from './cloudformation';
import { dropCloudFormationStatements, normalizeStatements } from './policy';
import { readAttribute, readNestedBlock, readResourceBlock } from './terraform';

import { buildContext, mainConfiguration, moduleDirectory } from './fixtures';
import { onlyEntry, policyTemplateFiles, readKeysTableProperties } from './fixtures';
import { readModulePolicy, readStackPolicy, stackTemplate } from './fixtures';

const readKeysTableBlock = () => readResourceBlock(mainConfiguration, 'aws_dynamodb_table', 'keys');

describe('the Terraform key module and the CloudFormation key stack', () => {
  it('give the wrapping key the same policy, statement for statement', () => {
    expect(normalizeStatements(readModulePolicy('key.json.tftpl'))).toEqual(
      normalizeStatements(readStackPolicy('WrappingKey', ['KeyPolicy'], true))
    );
  });

  it('let the same people assume the key custodian role, with MFA', () => {
    expect(normalizeStatements(readModulePolicy('custodian-trust.json.tftpl'))).toEqual(
      normalizeStatements(readStackPolicy('KeyCustodianRole', ['AssumeRolePolicyDocument'], true))
    );
  });

  for (const sendAlerts of [true, false]) {
    it(`grant the key custodian the same rights with alerts ${sendAlerts ? 'on' : 'off'}`, () => {
      const fromStack = readStackPolicy(
        'KeyCustodianRole',
        ['Policies', '0', 'PolicyDocument'],
        sendAlerts
      );
      const fromModule = sendAlerts
        ? normalizeStatements(
            readModulePolicy('custodian.json.tftpl'),
            readModulePolicy('custodian-alerts.json.tftpl')
          )
        : normalizeStatements(readModulePolicy('custodian.json.tftpl'));

      expect(fromModule).toEqual(dropCloudFormationStatements(normalizeStatements(fromStack)));
    });
  }

  it('give the audit log bucket the same policy', () => {
    expect(normalizeStatements(readModulePolicy('audit-bucket.json.tftpl'))).toEqual(
      normalizeStatements(readStackPolicy('AuditBucketPolicy', ['PolicyDocument'], true))
    );
  });

  it('give the alert topic the same policy', () => {
    expect(normalizeStatements(readModulePolicy('alert-topic.json.tftpl'))).toEqual(
      normalizeStatements(readStackPolicy('AlertTopicPolicy', ['PolicyDocument'], true))
    );
  });

  it('build the sealed records table on the same key, billing and expiry', () => {
    const tableBlock = readKeysTableBlock();
    const attributeBlock = readNestedBlock(tableBlock, 'attribute');
    const expiryBlock = readNestedBlock(tableBlock, 'ttl');
    const properties = readKeysTableProperties();
    const definition = onlyEntry(properties.AttributeDefinitions, 'attribute definition');
    const keyEntry = onlyEntry(properties.KeySchema, 'key schema entry');

    expect(readAttribute(attributeBlock, 'name')).toBe(definition.AttributeName);
    expect(readAttribute(attributeBlock, 'type')).toBe(definition.AttributeType);
    expect(readAttribute(tableBlock, 'hash_key')).toBe(keyEntry.AttributeName);
    expect(keyEntry.KeyType).toBe('HASH');
    expect(readAttribute(tableBlock, 'billing_mode')).toBe(properties.BillingMode);
    expect(readAttribute(expiryBlock, 'attribute_name')).toBe(
      properties.TimeToLiveSpecification.AttributeName
    );
    expect(readAttribute(expiryBlock, 'enabled')).toBe(
      String(properties.TimeToLiveSpecification.Enabled)
    );
  });

  it('protect the sealed records table the same way', () => {
    const tableBlock = readKeysTableBlock();
    const properties = readKeysTableProperties();

    expect(readAttribute(tableBlock, 'deletion_protection_enabled')).toBe(
      String(properties.DeletionProtectionEnabled)
    );
    expect(readAttribute(readNestedBlock(tableBlock, 'point_in_time_recovery'), 'enabled')).toBe(
      String(properties.PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled)
    );
    expect(readAttribute(readNestedBlock(tableBlock, 'server_side_encryption'), 'enabled')).toBe(
      String(properties.SSESpecification.SSEEnabled)
    );
  });

  it('keep the key, the table, the log bucket and the alert topic on a teardown', () => {
    const retainedByStack = Object.entries(stackTemplate.Resources)
      .filter(([, resource]) => resource.DeletionPolicy === 'Retain')
      .map(([name]) => name);
    const retainedByModule: [string, string][] = [
      ['aws_kms_key', 'wrapping'],
      ['aws_dynamodb_table', 'keys'],
      ['aws_s3_bucket', 'audit'],
      ['aws_sns_topic', 'alerts']
    ];

    expect(retainedByStack).toEqual(
      expect.arrayContaining(['WrappingKey', 'KeysTable', 'AuditBucket', 'AlertTopic'])
    );
    for (const [type, name] of retainedByModule) {
      const block = readResourceBlock(mainConfiguration, type, name);
      expect(readAttribute(readNestedBlock(block, 'lifecycle'), 'prevent_destroy')).toBe('true');
    }
  });

  it('render every policy template the module ships, and no others', () => {
    expect(readdirSync(join(moduleDirectory, 'policies')).sort()).toEqual(policyTemplateFiles);
    for (const file of policyTemplateFiles) {
      expect(mainConfiguration).toContain(`policies/${file}`);
      expect(readModulePolicy(file)).toBeTruthy();
    }
  });

  it('turn the alerts and the audit trail on under the same conditions', () => {
    const conditions = stackTemplate.Conditions;

    expect(evaluateCondition('SendAlerts', buildContext(true), conditions)).toBe(true);
    expect(evaluateCondition('CreateAuditTrail', buildContext(true), conditions)).toBe(true);
    expect(evaluateCondition('SendAlerts', buildContext(false), conditions)).toBe(false);
    expect(mainConfiguration).toMatch(/send_alerts\s*=\s*var\.alert_email != ""/);
    expect(mainConfiguration).toMatch(
      /create_audit_trail\s*=\s*var\.alert_email != "" && var\.create_audit_trail/
    );
  });
});
