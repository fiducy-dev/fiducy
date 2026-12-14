const closingBraceIndex = (configuration: string, openingBraceIndex: number): number => {
  let depth = 0;
  let isInsideString = false;
  for (let index = openingBraceIndex; index < configuration.length; index += 1) {
    const character = configuration[index];
    if (character === '\\') {
      index += 1;
    } else if (character === '"') {
      isInsideString = !isInsideString;
    } else if (!isInsideString && character === '{') {
      depth += 1;
    } else if (!isInsideString && character === '}') {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  throw new Error('A Terraform block never closes. Check the braces and the quoting in main.tf');
};

const sliceBlock = (configuration: string, header: string): string => {
  const headerIndex = configuration.indexOf(header);
  if (headerIndex < 0) {
    throw new Error(`main.tf has no ${header.trim()}`);
  }
  if (configuration.indexOf(header, headerIndex + 1) >= 0) {
    throw new Error(`main.tf declares ${header.trim()} more than once`);
  }
  const openingBraceIndex = headerIndex + header.length - 1;
  return configuration.slice(
    openingBraceIndex + 1,
    closingBraceIndex(configuration, openingBraceIndex)
  );
};

export const readResourceBlock = (configuration: string, type: string, name: string): string =>
  sliceBlock(configuration, `resource "${type}" "${name}" {`);

export const readNestedBlock = (block: string, name: string): string =>
  sliceBlock(block, `${name} {`);

export const readAttribute = (block: string, name: string): string => {
  const matches = [...block.matchAll(new RegExp(`^[ \\t]*${name}[ \\t]*=[ \\t]*(.+)$`, 'gm'))];
  const value = matches[0]?.[1];
  if (matches.length !== 1 || value === undefined) {
    throw new Error(`Expected exactly one ${name} here, found ${matches.length}`);
  }
  return value.trim().replace(/^"(.*)"$/, '$1');
};

export const renderPolicyTemplate = (source: string, values: Record<string, string>): unknown => {
  const rendered = source.replace(/\$\{([a-z0-9_]+)\}/g, (_match, name: string) => {
    const value = values[name];
    if (value === undefined) {
      throw new Error(`The template uses \${${name}}, which the parity test does not provide`);
    }
    if (/["\\]/.test(value) && !value.startsWith('[')) {
      throw new Error(`The parity test value for ${name} would break the rendered JSON`);
    }
    return value;
  });
  return JSON.parse(rendered);
};
