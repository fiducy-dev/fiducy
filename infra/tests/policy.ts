import { isRecord, onlyEntry, toList } from './values';

import type { NormalizedStatement, PolicyStatement } from './types';

const stableStringify = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
};

const toSortedStrings = (value: unknown): string[] =>
  toList(value)
    .map((entry) => String(entry))
    .sort();

const readStatement = (statement: unknown): PolicyStatement => {
  if (!isRecord(statement) || typeof statement.Effect !== 'string') {
    throw new Error(`A policy statement has no Effect: ${stableStringify(statement)}`);
  }
  return {
    sid: typeof statement.Sid === 'string' ? statement.Sid : '',
    effect: statement.Effect,
    principal: statement.Principal,
    actions: toSortedStrings(statement.Action),
    resources: statement.Resource === undefined ? [] : toSortedStrings(statement.Resource),
    condition: statement.Condition
  };
};

export const readStatements = (document: unknown): PolicyStatement[] => {
  const statements = isRecord(document) ? document.Statement : undefined;
  if (!Array.isArray(statements)) {
    throw new Error('A policy document has no Statement list');
  }
  return statements.map(readStatement);
};

export const readAllowances = (document: unknown): PolicyStatement[] =>
  readStatements(document).filter((statement) => statement.effect === 'Allow');

export const readTrustStatement = (document: unknown): PolicyStatement =>
  onlyEntry(readStatements(document), 'trust statement');

export const readDenials = (document: unknown, action: string): PolicyStatement[] =>
  readStatements(document).filter(
    (statement) => statement.effect === 'Deny' && statement.actions.includes(action)
  );

export const readSingleDenial = (document: unknown, action: string): PolicyStatement =>
  onlyEntry(readDenials(document, action), `statement denying ${action}`);

export const readDeniedActions = (document: unknown): string[] =>
  readStatements(document)
    .filter((statement) => statement.effect === 'Deny')
    .flatMap((statement) => statement.actions)
    .sort();

const normalizeStatement = (statement: PolicyStatement): NormalizedStatement => ({
  ...statement,
  principal: stableStringify(statement.principal ?? null),
  condition: stableStringify(statement.condition ?? null)
});

export const normalizeStatements = (...documents: unknown[]): NormalizedStatement[] =>
  documents
    .flatMap(readStatements)
    .map(normalizeStatement)
    .sort((left, right) => stableStringify(left).localeCompare(stableStringify(right)));

export const dropCloudFormationStatements = (
  statements: NormalizedStatement[]
): NormalizedStatement[] =>
  statements.filter((statement) => {
    const deploymentActions = statement.actions.filter((action) =>
      action.startsWith('cloudformation:')
    );
    if (deploymentActions.length === 0) {
      return true;
    }
    if (deploymentActions.length !== statement.actions.length) {
      throw new Error(
        `The statement granting ${statement.actions.join(', ')} mixes CloudFormation actions with others, so the parity test will not skip it`
      );
    }
    return false;
  });
