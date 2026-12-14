import type { NormalizedStatement, PolicyDocument } from './types';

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
  (Array.isArray(value) ? value : [value]).map((entry) => String(entry)).sort();

const normalizeStatement = (statement: unknown): NormalizedStatement => {
  const fields = statement as Record<string, unknown>;
  if (typeof fields.Effect !== 'string') {
    throw new Error(`A policy statement has no Effect: ${stableStringify(statement)}`);
  }
  return {
    sid: typeof fields.Sid === 'string' ? fields.Sid : '',
    effect: fields.Effect,
    principal: stableStringify(fields.Principal ?? null),
    actions: toSortedStrings(fields.Action),
    resources: fields.Resource === undefined ? [] : toSortedStrings(fields.Resource),
    condition: stableStringify(fields.Condition ?? null)
  };
};

const statementsOf = (document: unknown): unknown[] => {
  const statements = (document as PolicyDocument).Statement;
  if (!Array.isArray(statements)) {
    throw new Error('A policy document has no Statement list');
  }
  return statements;
};

export const normalizeStatements = (...documents: unknown[]): NormalizedStatement[] =>
  documents
    .flatMap(statementsOf)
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
