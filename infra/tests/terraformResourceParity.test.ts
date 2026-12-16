import { describe, expect, it } from 'bun:test';

import { readAttribute, readNestedBlock, readResourceBlock } from './terraform';
import { readChild, readOnlyEntry } from './values';

import { alertEmail, gatewayStackName, mainConfiguration } from './fixtures';
import { publicAccessFlags } from './fixtures';
import { keyTemplate, readKeyProperty } from './fixtures';

const readKeysTableBlock = () => readResourceBlock(mainConfiguration, 'aws_dynamodb_table', 'keys');

const readKeysTable = (...path: string[]) => readKeyProperty('KeysTable', path, true);

describe('the Terraform key module and the CloudFormation key stack resources', () => {
  it('build the sealed records table on the same key, billing and expiry', () => {
    const tableBlock = readKeysTableBlock();
    const attributeBlock = readNestedBlock(tableBlock, 'attribute');
    const expiryBlock = readNestedBlock(tableBlock, 'ttl');
    const definition = readOnlyEntry(readKeysTable('AttributeDefinitions'), 'attribute definition');
    const keyEntry = readOnlyEntry(readKeysTable('KeySchema'), 'key schema entry');

    expect(readChild(definition, 'AttributeName')).toBe(readAttribute(attributeBlock, 'name'));
    expect(readChild(definition, 'AttributeType')).toBe(readAttribute(attributeBlock, 'type'));
    expect(readChild(keyEntry, 'AttributeName')).toBe(readAttribute(tableBlock, 'hash_key'));
    expect(readChild(keyEntry, 'KeyType')).toBe('HASH');
    expect(readKeysTable('BillingMode')).toBe(readAttribute(tableBlock, 'billing_mode'));
    expect(readKeysTable('TimeToLiveSpecification', 'AttributeName')).toBe(
      readAttribute(expiryBlock, 'attribute_name')
    );
    expect(readAttribute(expiryBlock, 'enabled')).toBe(
      String(readKeysTable('TimeToLiveSpecification', 'Enabled'))
    );
  });

  it('protect the sealed records table the same way', () => {
    const tableBlock = readKeysTableBlock();

    expect(readAttribute(tableBlock, 'deletion_protection_enabled')).toBe(
      String(readKeysTable('DeletionProtectionEnabled'))
    );
    expect(readAttribute(readNestedBlock(tableBlock, 'point_in_time_recovery'), 'enabled')).toBe(
      String(readKeysTable('PointInTimeRecoverySpecification', 'PointInTimeRecoveryEnabled'))
    );
    expect(readAttribute(readNestedBlock(tableBlock, 'server_side_encryption'), 'enabled')).toBe(
      String(readKeysTable('SSESpecification', 'SSEEnabled'))
    );
  });

  it('create the wrapping key with the same waiting period, bypass and tag', () => {
    const keyBlock = readResourceBlock(mainConfiguration, 'aws_kms_key', 'wrapping');
    const readKey = (...path: string[]) => readKeyProperty('WrappingKey', path, true);
    const tag = readOnlyEntry(readKey('Tags'), 'key tag');

    expect(readAttribute(keyBlock, 'deletion_window_in_days')).toBe(
      String(readKey('PendingWindowInDays'))
    );
    expect(readAttribute(keyBlock, 'bypass_policy_lockout_safety_check')).toBe(
      String(readKey('BypassPolicyLockoutSafetyCheck'))
    );
    expect([readChild(tag, 'Key'), readChild(tag, 'Value')]).toEqual([
      'fiducy-stack',
      gatewayStackName
    ]);
    expect(keyBlock).toMatch(/tags = \{\s*fiducy-stack = var\.gateway_stack_name\s*\}/);
  });

  it('configure the audit log bucket the same way, old versions included', () => {
    const readBucket = (...path: string[]) => readKeyProperty('AuditBucket', path, true);
    const versioning = readResourceBlock(mainConfiguration, 'aws_s3_bucket_versioning', 'audit');
    const accessBlock = readResourceBlock(
      mainConfiguration,
      'aws_s3_bucket_public_access_block',
      'audit'
    );
    const lifecycleBlock = readResourceBlock(
      mainConfiguration,
      'aws_s3_bucket_lifecycle_configuration',
      'audit'
    );
    const rule = readNestedBlock(lifecycleBlock, 'rule');
    const stackRule = readOnlyEntry(
      readBucket('LifecycleConfiguration', 'Rules'),
      'lifecycle rule'
    );

    expect(readBucket('VersioningConfiguration', 'Status')).toBe(
      readAttribute(readNestedBlock(versioning, 'versioning_configuration'), 'status')
    );
    for (const [stackFlag, moduleFlag] of publicAccessFlags) {
      expect(readAttribute(accessBlock, moduleFlag)).toBe(
        String(readBucket('PublicAccessBlockConfiguration', stackFlag))
      );
    }
    expect(readChild(stackRule, 'Id')).toBe(readAttribute(rule, 'id'));
    expect(readChild(stackRule, 'Status')).toBe(readAttribute(rule, 'status'));
    expect(readAttribute(readNestedBlock(rule, 'expiration'), 'days')).toBe(
      String(readChild(stackRule, 'ExpirationInDays'))
    );
    expect(lifecycleBlock).not.toContain('noncurrent_version_expiration');
  });

  it('send the alerts to the same address over the same protocol', () => {
    const topicBlock = readResourceBlock(mainConfiguration, 'aws_sns_topic', 'alerts');
    const subscriptionBlock = readResourceBlock(
      mainConfiguration,
      'aws_sns_topic_subscription',
      'alert_email'
    );
    const readTopic = (...path: string[]) => readKeyProperty('AlertTopic', path, true);
    const subscription = readOnlyEntry(readTopic('Subscription'), 'topic subscription');

    expect(readTopic('DisplayName')).toBe(readAttribute(topicBlock, 'display_name'));
    expect(readChild(subscription, 'Protocol')).toBe(readAttribute(subscriptionBlock, 'protocol'));
    expect(readChild(subscription, 'Endpoint')).toBe(alertEmail);
    expect(readAttribute(subscriptionBlock, 'endpoint')).toBe('var.alert_email');
  });

  it('keep the key, the table, the log bucket and the alert topic on a teardown', () => {
    const retainedByStack = Object.entries(keyTemplate.Resources)
      .filter(
        ([, resource]) =>
          resource.DeletionPolicy === 'Retain' && resource.UpdateReplacePolicy === 'Retain'
      )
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

  it('order the bucket policy and the topic policy after what they would refuse', () => {
    const bucketPolicyBlock = readResourceBlock(mainConfiguration, 'aws_s3_bucket_policy', 'audit');
    const topicPolicyBlock = readResourceBlock(mainConfiguration, 'aws_sns_topic_policy', 'alerts');

    expect(readAttribute(bucketPolicyBlock, 'depends_on')).toContain(
      'aws_s3_bucket_lifecycle_configuration.audit'
    );
    expect(readAttribute(topicPolicyBlock, 'depends_on')).toContain(
      'aws_sns_topic_subscription.alert_email'
    );
  });
});
