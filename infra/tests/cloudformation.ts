import { parse } from 'yaml';

import type { CloudFormationIntrinsic, CloudFormationTemplate, EvaluationContext } from './types';

const intrinsicNames = [
  'Ref',
  'Sub',
  'GetAtt',
  'If',
  'Not',
  'Equals',
  'And',
  'Or',
  'Condition',
  'Select',
  'Join'
];

const collections = [undefined, 'seq', 'map'] as const;

export const noValue = Symbol('AWS::NoValue');

const toPlainValue = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && 'toJSON' in value
    ? (value as { toJSON: () => unknown }).toJSON()
    : value;

const customTags = intrinsicNames.flatMap((name) =>
  collections.map((collection) => ({
    tag: `!${name}`,
    collection,
    resolve: (argument: unknown) => ({ intrinsic: name, argument: toPlainValue(argument) })
  }))
);

export const parseTemplate = (source: string): CloudFormationTemplate =>
  parse(source, { customTags: customTags as never }) as CloudFormationTemplate;

const isIntrinsic = (node: unknown): node is CloudFormationIntrinsic =>
  typeof node === 'object' && node !== null && 'intrinsic' in node && 'argument' in node;

const lookupName = (name: string, context: EvaluationContext): string | string[] => {
  const found =
    context.parameters[name] ??
    context.pseudoParameters[name] ??
    context.resourceReferences[name] ??
    context.resourceAttributes[name];
  if (found === undefined) {
    throw new Error(`The template references ${name}, which the parity test does not define`);
  }
  return found;
};

const substitute = (pattern: string, context: EvaluationContext): string =>
  pattern.replace(/\$\{([^}]+)\}/g, (_match, name: string) => {
    const found = lookupName(name, context);
    if (typeof found !== 'string') {
      throw new Error(`Fn::Sub cannot insert the list ${name}`);
    }
    return found;
  });

export const evaluate = (
  node: unknown,
  context: EvaluationContext,
  conditions: Record<string, unknown>
): unknown => {
  const resolve = (child: unknown) => evaluate(child, context, conditions);

  if (isIntrinsic(node)) {
    return evaluateIntrinsic(node, context, conditions);
  }
  if (Array.isArray(node)) {
    return node.map(resolve).filter((entry) => entry !== noValue);
  }
  if (typeof node === 'object' && node !== null) {
    const entries = Object.entries(node)
      .map(([key, value]) => [key, resolve(value)] as const)
      .filter(([, value]) => value !== noValue);
    return Object.fromEntries(entries);
  }
  return node;
};

export const evaluateCondition = (
  name: string,
  context: EvaluationContext,
  conditions: Record<string, unknown>
): boolean => {
  const definition = conditions[name];
  if (definition === undefined) {
    throw new Error(`The template uses condition ${name}, which it never defines`);
  }
  const result = evaluate(definition, context, conditions);
  if (typeof result !== 'boolean') {
    throw new Error(`Condition ${name} did not evaluate to true or false`);
  }
  return result;
};

const evaluateIntrinsic = (
  node: CloudFormationIntrinsic,
  context: EvaluationContext,
  conditions: Record<string, unknown>
): unknown => {
  const resolve = (child: unknown) => evaluate(child, context, conditions);
  const argument = node.argument;

  if (node.intrinsic === 'Ref') {
    return argument === 'AWS::NoValue' ? noValue : lookupName(String(argument), context);
  }
  if (node.intrinsic === 'Sub') {
    return substitute(String(argument), context);
  }
  if (node.intrinsic === 'GetAtt') {
    return lookupName(
      Array.isArray(argument) ? (argument as string[]).join('.') : String(argument),
      context
    );
  }
  if (node.intrinsic === 'Condition') {
    return evaluateCondition(String(argument), context, conditions);
  }
  if (node.intrinsic === 'If') {
    const [name, whenTrue, whenFalse] = argument as [string, unknown, unknown];
    return evaluateCondition(name, context, conditions) ? resolve(whenTrue) : resolve(whenFalse);
  }
  if (node.intrinsic === 'Equals') {
    const [left, right] = (argument as unknown[]).map(resolve);
    return JSON.stringify(left) === JSON.stringify(right);
  }
  if (node.intrinsic === 'Not') {
    return !(argument as unknown[]).map(resolve)[0];
  }
  if (node.intrinsic === 'And') {
    return (argument as unknown[]).map(resolve).every(Boolean);
  }
  if (node.intrinsic === 'Or') {
    return (argument as unknown[]).map(resolve).some(Boolean);
  }
  throw new Error(`The parity test does not understand Fn::${node.intrinsic}`);
};
