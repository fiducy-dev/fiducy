import { describe, expect, it } from 'bun:test';

import { readDenials, readDeniedActions, readSingleDenial } from './policy';

import { accountID, custodianRoleUniqueID, enclaveConfigSha384 } from './fixtures';
import { enclaveImageSha384, readKeyProperty } from './fixtures';

const keyPolicy = readKeyProperty('WrappingKey', ['KeyPolicy'], true);

const custodianRoleOrRootUser = {
  StringNotLike: { 'aws:userid': [`${custodianRoleUniqueID}:*`, accountID] }
};

const pinnedImageAttestation = {
  StringNotEqualsIgnoreCase: { 'kms:RecipientAttestation:ImageSha384': enclaveImageSha384 }
};

const pinnedConfigAttestation = {
  StringNotEqualsIgnoreCase: { 'kms:RecipientAttestation:PCR16': enclaveConfigSha384 }
};

describe('the wrapping key policy in infra/aws/key.yaml', () => {
  for (const action of [
    'kms:PutKeyPolicy',
    'kms:ScheduleKeyDeletion',
    'kms:DisableKey',
    'kms:CreateGrant'
  ]) {
    it(`refuses ${action} to every caller but the key custodian role and the root user`, () => {
      const statement = readSingleDenial(keyPolicy, action);

      expect(statement.principal).toBe('*');
      expect(statement.resources).toEqual(['*']);
      expect(statement.condition).toEqual(custodianRoleOrRootUser);
    });
  }

  it('refuses a Decrypt unless the caller attests to the pinned image and the pinned config', () => {
    const denials = readDenials(keyPolicy, 'kms:Decrypt');

    expect(denials).toHaveLength(2);
    expect(denials.map((statement) => statement.condition)).toEqual(
      expect.arrayContaining([pinnedImageAttestation, pinnedConfigAttestation])
    );
    for (const statement of denials) {
      expect(statement.principal).toBe('*');
      expect(statement.resources).toEqual(['*']);
      expect(statement.actions).toEqual(['kms:Decrypt']);
    }
  });

  it('refuses ReEncrypt to every caller, with no condition that lets anyone past', () => {
    const statement = readSingleDenial(keyPolicy, 'kms:ReEncrypt*');

    expect(statement.principal).toBe('*');
    expect(statement.resources).toEqual(['*']);
    expect(statement.condition).toBeUndefined();
  });

  it('refuses these actions and no others', () => {
    expect(readDeniedActions(keyPolicy)).toEqual([
      'kms:CreateGrant',
      'kms:Decrypt',
      'kms:Decrypt',
      'kms:DisableKey',
      'kms:PutKeyPolicy',
      'kms:ReEncrypt*',
      'kms:ScheduleKeyDeletion'
    ]);
  });
});
