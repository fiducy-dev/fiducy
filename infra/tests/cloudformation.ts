import { parse } from 'yaml';

import { isRecord, toList } from './values';

import type { CollectionTag, ScalarTag, Tags } from 'yaml';
import type { CloudFormationIntrinsic, CloudFormationResource } from './types';
import type { CloudFormationTemplate, EvaluationContext } from './types';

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

export const noValue = Symbol('AWS::NoValue');

const scalarTag = (name: string): ScalarTag => ({
  tag: `!${name}`,
  resolve: (argument) => ({ intrinsic: name, argument })
});

const collectionTag = (name: string, collection: 'seq' | 'map'): CollectionTag => ({
  tag: `!${name}`,
  collection,
  resolve: (argument) => ({ intrinsic: name, argument: argument.toJSON() })
});

const customTags: Tags = intrinsicNames.flatMap((name) => [
  scalarTag(name),
  collectionTag(name, 'seq'),
  collectionTag(name, 'map')
]);

const readResource = (name: string, value: unknown): CloudFormationResource => {
  if (!isRecord(value) || typeof value.Type !== 'string') {
    throw new Error(`The template resource ${name} has no Type`);
  }
  if (value.Properties !== undefined && !isRecord(value.Properties)) {
    throw new Error(`The template resource ${name} has Properties that are not a mapping`);
  }
  const readAttribute = (attribute: string) => {
    const read = value[attribute];
    return typeof read === 'string' ? read : undefined;
  };

  return {
    Type: value.Type,
    Condition: readAttribute('Condition'),
    DeletionPolicy: readAttribute('DeletionPolicy'),
    UpdateReplacePolicy: readAttribute('UpdateReplacePolicy'),
    DependsOn: value.DependsOn,
    Properties: isRecord(value.Properties) ? value.Properties : {}
  };
};

export const parseTemplate = (source: string): CloudFormationTemplate => {
  const document = parse(source, { customTags });
  if (!isRecord(document) || !isRecord(document.Resources)) {
    throw new Error('A CloudFormation template must have a Resources section');
  }
  return {
    Conditions: isRecord(document.Conditions) ? document.Conditions : {},
    Resources: Object.fromEntries(
      Object.entries(document.Resources).map(([name, resource]) => [
        name,
        readResource(name, resource)
      ])
    )
  };
};

const isIntrinsic = (node: unknown): node is CloudFormationIntrinsic =>
  isRecord(node) && 'intrinsic' in node && 'argument' in node;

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
  if (isRecord(node)) {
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
    return lookupName(toList(argument).map(String).join('.'), context);
  }
  if (node.intrinsic === 'Condition') {
    return evaluateCondition(String(argument), context, conditions);
  }
  if (node.intrinsic === 'If') {
    const [name, whenTrue, whenFalse] = toList(argument);
    return evaluateCondition(String(name), context, conditions)
      ? resolve(whenTrue)
      : resolve(whenFalse);
  }
  if (node.intrinsic === 'Equals') {
    const [left, right] = toList(argument).map(resolve);
    return JSON.stringify(left) === JSON.stringify(right);
  }
  if (node.intrinsic === 'Not') {
    return !toList(argument).map(resolve)[0];
  }
  if (node.intrinsic === 'And') {
    return toList(argument).map(resolve).every(Boolean);
  }
  if (node.intrinsic === 'Or') {
    return toList(argument).map(resolve).some(Boolean);
  }
  throw new Error(`The parity test does not understand Fn::${node.intrinsic}`);
};
