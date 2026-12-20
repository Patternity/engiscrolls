import type { Scroll } from './model';

export const scrollPath = (id: string) => `scroll/${id}/`;

export type Facet = 'type' | 'platform' | 'difficulty' | 'category';
export type Filters = Record<Facet, string[]> & { query: string; sort: string };
export const defaults: Filters = { query: '', category: [], platform: [], difficulty: [], type: [], sort: 'title' };

export function facetValues(scroll: Scroll, facet: Facet): readonly string[] {
  const { metadata } = scroll;
  switch (facet) {
    case 'type': return [metadata.type];
    case 'platform': return metadata.platforms ?? [];
    case 'difficulty': return metadata.difficulty ? [metadata.difficulty] : [];
    case 'category': return metadata.categories;
  }
}

export function filterScrolls(scrolls: Scroll[], filters: Filters) {
  const tokens = filters.query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return scrolls.filter(scroll => {
    const { metadata: m, entry } = scroll;
    const text = JSON.stringify([m, entry.owner.login, entry.id]).toLowerCase();
    return tokens.every(token => text.includes(token)) &&
      (['type', 'platform', 'difficulty', 'category'] as const).every(facet =>
        !filters[facet].length || facetValues(scroll, facet).some(value => filters[facet].includes(value)));
  }).sort((a, b) => {
    if (filters.sort === 'author') {
      return a.entry.owner.login.localeCompare(b.entry.owner.login) || a.metadata.title.localeCompare(b.metadata.title);
    }
    const direction = filters.sort === 'title-desc' ? -1 : 1;
    return direction * a.metadata.title.localeCompare(b.metadata.title);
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
