import type { Card } from './v31/site';
import { formatLocator } from './v31/core';

/** Source repository of EngiScrolls itself. */
export const registry = 'https://github.com/Patternity/engiscrolls';
/** EngiScroll Onboarding, addressed by its repository ID. */
export const onboardingPage = '#/s/1496461643';

/** Categories offered as filters even before any scroll uses them. */
export const initialCategories = [
  'Software Engineering', 'Hardware Engineering', 'Networking', 'System Administration',
  'Smart Home', 'Embedded Systems', 'Game Development', 'Game Integration',
  'Artificial Intelligence', 'Research', 'Developer Tools', 'Security', 'Troubleshooting',
];

/** Address of a certified scroll page. */
export const cardPath = (card: Pick<Card, 'repositoryId' | 'packageRoot'>) => '#/' + formatLocator(card.repositoryId, card.packageRoot);

/** What filters and sorting read: verified cards and index entries that still await verification both have it. */
export type Listed = Pick<Card, 'repositoryId' | 'packageRoot' | 'fullName' | 'stars' | 'meta'>;

export type Facet = 'type' | 'platform' | 'difficulty' | 'category';
export type Filters = Record<Facet, string[]> & { query: string; sort: string };
export const defaults: Filters = { query: '', category: [], platform: [], difficulty: [], type: [], sort: 'popular' };

export function facetValues(card: Listed, facet: Facet): readonly string[] {
  const { meta } = card;
  switch (facet) {
    case 'type': return [meta.type];
    case 'platform': return meta.platforms;
    case 'difficulty': return meta.difficulty ? [meta.difficulty] : [];
    case 'category': return meta.categories;
  }
}

const searchText = new WeakMap<Listed, string>();
const alphabet = new Intl.Collator('en', { sensitivity: 'base' });
export const catalogSorts = [
  ['popular', 'Popular'], ['newest', 'Newest'], ['updated', 'Recently Certified'],
  ['title', 'Alphabetical (A–Z)'], ['title-desc', 'Alphabetical (Z–A)'], ['author', 'Author'],
] as const;

export function matchCards<T extends Listed>(cards: T[], filters: Filters): T[] {
  const tokens = filters.query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return cards.filter(card => {
    if (tokens.length) {
      let text = searchText.get(card);
      if (text === undefined) {
        const { meta } = card;
        text = [meta.title, meta.summary, meta.type, meta.difficulty ?? '', ...meta.categories, ...meta.tags, ...meta.platforms, ...meta.authors,
          meta.ownerLogin, card.fullName, meta.id].join('\n').toLowerCase();
        searchText.set(card, text);
      }
      if (!tokens.every(token => text.includes(token))) return false;
    }
    return (['type', 'platform', 'difficulty', 'category'] as const).every(facet =>
      !filters[facet].length || facetValues(card, facet).some(value => filters[facet].includes(value)));
  });
}

export function filterCards<T extends Listed>(cards: T[], filters: Filters): T[] {
  const matches = matchCards(cards, filters);
  const score = (card: Listed) => filters.sort === 'popular' ? card.stars
    : filters.sort === 'newest' ? Date.parse(card.meta.createdAt ?? '') || -1
    : filters.sort === 'updated' ? Date.parse(card.meta.issuedAt) || -1 : 0;
  return matches.sort((a, b) => {
    const byTitle = alphabet.compare(a.meta.title, b.meta.title);
    const byId = a.repositoryId - b.repositoryId || (a.packageRoot < b.packageRoot ? -1 : a.packageRoot > b.packageRoot ? 1 : 0);
    if (filters.sort === 'author') return alphabet.compare(a.meta.ownerLogin, b.meta.ownerLogin) || byTitle || byId;
    return score(b) - score(a) || (filters.sort === 'title-desc' ? -byTitle : byTitle) || byId;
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
