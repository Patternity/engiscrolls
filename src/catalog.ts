import type { Scroll } from './model';
import type { CommunitySnapshot } from './community-model';

export const scrollPath = (id: string) => `scroll/${id}/`;

export type Facet = 'type' | 'platform' | 'difficulty' | 'category';
export type Filters = Record<Facet, string[]> & { query: string; sort: string };
export const defaults: Filters = { query: '', category: [], platform: [], difficulty: [], type: [], sort: 'popular' };

export function facetValues(scroll: Scroll, facet: Facet): readonly string[] {
  const { metadata } = scroll;
  switch (facet) {
    case 'type': return [metadata.type];
    case 'platform': return metadata.platforms ?? [];
    case 'difficulty': return metadata.difficulty ? [metadata.difficulty] : [];
    case 'category': return metadata.categories;
  }
}

const searchText = new WeakMap<Scroll, string>();
const alphabet = new Intl.Collator('en', { sensitivity: 'base' });
export const catalogSorts = [
  ['popular', 'Popular'], ['newest', 'Newest'], ['updated', 'Recently Updated'],
  ['title', 'Alphabetical (A–Z)'], ['title-desc', 'Alphabetical (Z–A)'], ['author', 'Author'],
] as const;

export function repositoryStars(scroll: Scroll, snapshot?: CommunitySnapshot) {
  if (scroll.certified && Number.isSafeInteger(scroll.certified.stars)) return scroll.certified.stars;
  const repository = snapshot?.repos[scroll.entry.source.repositoryId];
  const count = repository?.stars;
  return repository?.id === scroll.entry.source.repositoryId && Number.isSafeInteger(count) && count! >= 0 ? count! : undefined;
}

// Search only metadata values. Serializing whole objects would also match
// property names such as "title" or "license" in every entry.
function textValues(value: unknown, output: string[] = []): string[] {
  if (typeof value === 'string') output.push(value);
  else if (Array.isArray(value)) for (const item of value) textValues(item, output);
  else if (value && typeof value === 'object') for (const item of Object.values(value)) textValues(item, output);
  return output;
}

export function matchScrolls(scrolls: Scroll[], filters: Filters) {
  const tokens = filters.query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return scrolls.filter(scroll => {
    if (tokens.length) {
      let text = searchText.get(scroll);
      if (text === undefined) {
        text = textValues([scroll.metadata, scroll.entry.owner.login, scroll.entry.id]).join('\n').toLowerCase();
        searchText.set(scroll, text);
      }
      if (!tokens.every(token => text.includes(token))) return false;
    }
    return (['type', 'platform', 'difficulty', 'category'] as const).every(facet =>
      !filters[facet].length || facetValues(scroll, facet).some(value => filters[facet].includes(value)));
  });
}

export function filterScrolls(scrolls: Scroll[], filters: Filters, snapshot?: CommunitySnapshot) {
  const matches = matchScrolls(scrolls, filters);
  const primary = new Map(matches.map(scroll => {
    const score = filters.sort === 'popular' ? repositoryStars(scroll, snapshot) ?? -1
      : filters.sort === 'newest' ? Date.parse(scroll.firstPublishedAt ?? '') || -1
      : filters.sort === 'updated' ? Date.parse(scroll.updatedAt ?? '') || -1 : 0;
    return [scroll, score];
  }));
  return matches.sort((a, b) => {
    const byTitle = alphabet.compare(a.metadata.title, b.metadata.title);
    const byId = a.entry.id < b.entry.id ? -1 : Number(a.entry.id > b.entry.id);
    if (filters.sort === 'author') return alphabet.compare(a.entry.owner.login, b.entry.owner.login) || byTitle || byId;
    if (filters.sort === 'updated') {
      return primary.get(b)! - primary.get(a)! || (b.epoch ?? 0) - (a.epoch ?? 0) || byTitle || byId;
    }
    return primary.get(b)! - primary.get(a)! || (filters.sort === 'title-desc' ? -byTitle : byTitle) || byId;
  });
}

export function safeLink(input: string, revisionRoot?: string) {
  try {
    if (/^[\s\u0000-\u0020]|\\|^\/\//u.test(input)) return '';
    const url = revisionRoot ? new URL(input, revisionRoot) : new URL(input);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    if (revisionRoot && !/^[a-z][a-z0-9+.-]*:/i.test(input) && !url.href.startsWith(revisionRoot)) return '';
    return url.href;
  } catch {
    return '';
  }
}

export function download(name: string, content: string, type = 'text/markdown') {
  const url = URL.createObjectURL(new Blob([content], { type: type + ';charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
