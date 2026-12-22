import schemaIndex from '../schemas/index.json' with { type: 'json' };

/** What a specification release documents and renders. Keys are release versions. */
export interface SpecRelease {
  summary: string;
  /** Files of the release's documentation directory, with an optional link label for the Specification page. */
  documents: Record<string, string | null>;
  markdown: { tables: boolean; syntaxHighlighting: boolean; localImages: boolean };
  /** The release whose full text the Specification page embeds and whose page links EngiScroll Onboarding. */
  embedded?: boolean;
}

const rich = { tables: true, syntaxHighlighting: true, localImages: true };

/**
 * Release notes of every published specification. schemas/index.json decides
 * which versions exist; tests require an entry here for each of them.
 */
export const specReleases: Record<string, SpecRelease> = {
  '2.1.0': { summary: 'Declares package audience and authorship while preserving the 2.0.0 package format.',
    documents: { 'README.md': null, 'community-trust.md': 'Agent Only community policy' }, markdown: rich },
  '2.0.0': { summary: 'Portable source-only packages, Agent Skills and immutable distribution.',
    documents: { 'README.md': null, 'community.md': null, 'onboarding.md': null }, markdown: rich, embedded: true },
  '1.0.0': { summary: 'Single Markdown scroll with JSON metadata.', documents: {},
    markdown: { tables: false, syntaxHighlighting: false, localImages: false } },
};

const parts = (version: string) => version.split('.').map(Number);
const compare = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)];
  for (let index = 0; index < 3; index++) if (x[index] !== y[index]) return x[index] - y[index];
  return 0;
};

/** Published manifest specification versions, newest first. */
export const specVersions: string[] = [...schemaIndex.manifest].sort((a, b) => compare(b, a));
/** Newest EngiScroll specification version. */
export const currentSpecVersion = specVersions[0];

/** Source directory of a release's documentation: 2.0.0 is specification/v2, 2.1.0 is specification/v2.1. */
export const specSourceDirectory = (version: string) => 'specification/v' + version.replace(/(?:\.0)+$/, '');

/** Path of a specification document in its newest release that contains it. */
export function specDocument(name: string) {
  const version = specVersions.find(item => name in (specReleases[item]?.documents ?? {}));
  if (!version) throw new Error(`No published specification contains ${name}`);
  return `specification/${version}/${name}`;
}
