import { describe, expect, it } from 'bun:test';

import { readAttribute, readNestedBlock, readResourceBlock } from './terraform';
import { onlyEntry } from './values';

import { alertEmail, gatewayStackName, mainConfiguration } from './fixtures';
import { publicAccessFlags } from './fixtures';
import { keyTemplate, readKeyProperty } from './fixtures';

import type { AlertTopicProperties, AuditBucketProperties } from './types';
import type { KeyProperties, KeysTableProperties } from './types';

const readKeysTableBlock = () => readResourceBlock(mainConfiguration, 'aws_dynamodb_table', 'keys');

const readKeysTableProperties = () => readKeyProperty('KeysTable', [], true) as KeysTableProperties;

describe('the Terraform key module and the CloudFormation key stack resources', () => {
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

  it('create the wrapping key with the same waiting period, bypass and tag', () => {
    const keyBlock = readResourceBlock(mainConfiguration, 'aws_kms_key', 'wrapping');
    const properties = readKeyProperty('WrappingKey', [], true) as KeyProperties;
    const tag = onlyEntry(properties.Tags, 'key tag');

    expect(readAttribute(keyBlock, 'deletion_window_in_days')).toBe(
      String(properties.PendingWindowInDays)
    );
    expect(readAttribute(keyBlock, 'bypass_policy_lockout_safety_check')).toBe(
      String(properties.BypassPolicyLockoutSafetyCheck)
    );
    expect([tag.Key, tag.Value]).toEqual(['fiducy-stack', gatewayStackName]);
    expect(keyBlock).toMatch(/tags = \{\s*fiducy-stack = var\.gateway_stack_name\s*\}/);
  });

  it('configure the audit log bucket the same way, old versions included', () => {
    const properties = readKeyProperty('AuditBucket', [], true) as AuditBucketProperties;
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
    const stackRule = onlyEntry(properties.LifecycleConfiguration.Rules, 'lifecycle rule');

    expect(readAttribute(readNestedBlock(versioning, 'versioning_configuration'), 'status')).toBe(
      properties.VersioningConfiguration.Status
    );
    for (const [stackFlag, moduleFlag] of publicAccessFlags) {
      expect(readAttribute(accessBlock, moduleFlag)).toBe(
        String(properties.PublicAccessBlockConfiguration[stackFlag])
      );
    }
    expect(readAttribute(rule, 'id')).toBe(stackRule.Id);
    expect(readAttribute(rule, 'status')).toBe(stackRule.Status);
    expect(readAttribute(readNestedBlock(rule, 'expiration'), 'days')).toBe(
      String(stackRule.ExpirationInDays)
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
    const properties = readKeyProperty('AlertTopic', [], true) as AlertTopicProperties;
    const subscription = onlyEntry(properties.Subscription, 'topic subscription');

    expect(readAttribute(topicBlock, 'display_name')).toBe(properties.DisplayName);
    expect(readAttribute(subscriptionBlock, 'protocol')).toBe(subscription.Protocol);
    expect(subscription.Endpoint).toBe(alertEmail);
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
