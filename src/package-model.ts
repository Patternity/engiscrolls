export const schemaBase = 'https://patternity.github.io/engiscrolls/schemas/';
export const pathPattern = /^(?:[A-Za-z0-9][A-Za-z0-9_.-]*\/){0,7}[A-Za-z0-9][A-Za-z0-9_.-]*$/;

export function packagePath(path: string) {
  return path.length <= 180 && pathPattern.test(path) && path.split('/').every(part =>
    !part.endsWith('.') && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part) &&
    !['node_modules', 'vendor-packages', 'dist', '__pycache__'].includes(part.toLowerCase()));
}

export type Audience = 'general' | 'agent-only';
export type Authorship = 'human' | 'agent' | 'collaborative';

export interface PackageManifest {
  $schema: string;
  schemaVersion: '2.0.0' | '2.1.0';
  audience?: Audience;
  authorship?: Authorship;
  id: string;
  version: string;
  title: string;
  description: string;
  authors: string[];
  license: string;
  type: string;
  categories: string[];
  tags?: string[];
  difficulty?: string;
  compatibility?: string[];
  maturity?: string;
  entrypoints: { readme: 'README.md'; agents: 'AGENTS.md'; scroll: 'SCROLL.md'; skill: 'SKILL.md' };
  requirements: 'requirements.json';
  cover?: string;
  inputs?: string;
  resources?: string[];
  evidence?: { path: string; level: string }[];
}

export interface Requirements {
  operatingSystems: string[];
  architectures: string[];
  agentCapabilities: string[];
  tools: { name: string; necessity: string; version?: string; condition?: string }[];
  network: string;
  networkNotes?: string;
}

export interface PackageFile { path: string; size: number; sha256: string }

export interface Distribution {
  manifest: PackageManifest;
  requirements: Requirements;
  readme: string;
  skill: string;
  inventory: PackageFile[];
  archive: string;
  sha256: string;
  images: Record<string, string>;
}

export function localReference(url: string, from: string) {
  if (url.startsWith('#')) return from;
  const [path] = url.split('#');
  if (!path || /[?%\\:\s]/.test(path) || path.startsWith('/')) return;
  const parts = from.split('/').slice(0, -1);
  for (const part of path.split('/')) {
    if (!part) return;
    if (part === '..') {
      if (!parts.length) return;
      parts.pop();
    } else if (part !== '.') {
      parts.push(part);
    }
  }
  const normalized = parts.join('/');
  if (packagePath(normalized)) return normalized;
}
