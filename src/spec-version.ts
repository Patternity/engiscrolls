import schemaIndex from '../schemas/index.json';

const parts = (version: string) => version.split('.').map(Number);
const newer = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)];
  for (let index = 0; index < 3; index++) if (x[index] !== y[index]) return x[index] > y[index] ? a : b;
  return a;
};

/**
 * Newest EngiScroll specification (manifest schema) version. It is read from the
 * published schema index, so a specification release updates every label that uses it.
 */
export const currentSpecVersion: string = schemaIndex.manifest.reduce(newer);
