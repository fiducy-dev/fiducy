import { describe, expect, it } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { evaluateCondition } from './cloudformation';
import { dropCloudFormationStatements, normalizeStatements } from './policy';

import { buildContext, mainConfiguration, moduleDirectory } from './fixtures';
import { policyTemplateFiles, readModulePolicy, readStackProperty } from './fixtures';
import { stackTemplate } from './fixtures';

describe('the Terraform key module and the CloudFormation key stack policies', () => {
  it('give the wrapping key the same policy, statement for statement', () => {
    expect(normalizeStatements(readModulePolicy('key.json.tftpl'))).toEqual(
      normalizeStatements(readStackProperty('WrappingKey', ['KeyPolicy'], true))
    );
  });

  it('let the same people assume the key custodian role, with MFA', () => {
    expect(normalizeStatements(readModulePolicy('custodian-trust.json.tftpl'))).toEqual(
      normalizeStatements(readStackProperty('KeyCustodianRole', ['AssumeRolePolicyDocument'], true))
    );
  });

  for (const sendAlerts of [true, false]) {
    it(`grant the key custodian the same rights with alerts ${sendAlerts ? 'on' : 'off'}`, () => {
      const fromStack = readStackProperty(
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
      normalizeStatements(readStackProperty('AuditBucketPolicy', ['PolicyDocument'], true))
    );
  });

  it('give the alert topic the same policy', () => {
    expect(normalizeStatements(readModulePolicy('alert-topic.json.tftpl'))).toEqual(
      normalizeStatements(readStackProperty('AlertTopicPolicy', ['PolicyDocument'], true))
    );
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
