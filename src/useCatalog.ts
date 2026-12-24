import { useCallback, useEffect, useRef, useState } from 'react';
import { loadTrust, searchPage, verifyAll, SiteFailure, type Card, type CardMeta } from './v31/site';
import { loadIndex, verifyEntry } from './v32/site-index';
import type { IndexEntry } from './v32/catalog-index';
import type { TrustSnapshot2 } from './v31/core';

/** An index entry that is listed but not verified yet. It is never shown as a card. */
export interface PendingCard {
  pending: true; repositoryId: number; packageRoot: string; fullName: string; stars: number; meta: CardMeta; entry: IndexEntry;
}
export type Listing = Card | PendingCard;
export const isCard = (item: Listing): item is Card => 'verified' in item;
export const listingKey = (item: Pick<Card, 'repositoryId' | 'packageRoot'>) => `${item.repositoryId}/${item.packageRoot}`;

/**
 * Progress of the browser-side catalog. With the catalog index, every listed
 * package can be filtered, and a card is shown once its certificate verifies.
 * Without it, GitHub Search candidates are verified page by page, as in 3.1.
 */
export interface CatalogData {
  status: 'idle' | 'loading' | 'ready' | 'error';
  source: 'index' | 'search';
  /** Verified cards only. */
  cards: Card[];
  /** What filters see: verified cards and index entries awaiting verification. */
  listings: Listing[];
  checked: number;
  skipped: number;
  total: number;
  hasMore: boolean;
  loadingMore: boolean;
  /** When the index was generated, in index mode. */
  generatedAt?: string;
  /** Set when the index was unavailable and GitHub Search was used instead. */
  fallback?: boolean;
  error?: SiteFailure;
}

/** Search pages loaded without asking; each page is one Search request (anonymous limit: 10 per minute). */
const automaticPages = 5;
/** Certificates verified at the same time in index mode. */
const concurrency = 4;
const initial: CatalogData = { status: 'idle', source: 'index', cards: [], listings: [], checked: 0, skipped: 0, total: 0, hasMore: false, loadingMore: false };

const pendingFrom = (entry: IndexEntry): PendingCard => ({ pending: true, repositoryId: entry.repositoryId, packageRoot: entry.packageRoot,
  fullName: entry.fullName, stars: entry.stars, meta: entry.meta, entry });

export function useCatalog(active: boolean) {
  const [data, setData] = useState<CatalogData>(initial);
  const progress = useRef({ ...initial, page: 1 });
  const running = useRef(false);
  const index = useRef<{ trust: TrustSnapshot2; started: Set<string>; queue: IndexEntry[]; active: number } | undefined>(undefined);

  const publish = useCallback(() => setData({ ...progress.current }), []);

  /** 3.1 discovery: one Search page after another, each candidate verified before it is listed. */
  const search = useCallback(async (pages: number) => {
    const current = progress.current;
    setData(previous => ({ ...previous, status: previous.cards.length ? 'ready' : 'loading', loadingMore: true, error: undefined }));
    try {
      const trust = await loadTrust();
      for (let page = 0; page < pages && current.hasMore; page++) {
        const result = await searchPage('', current.page);
        const verified = await verifyAll(result.items, trust);
        const known = new Set(current.cards.map(listingKey));
        const cards = verified.filter((item): item is Card => 'verified' in item && !known.has(listingKey(item)));
        current.cards = [...current.cards, ...cards];
        current.listings = current.cards;
        current.checked += result.items.length;
        current.skipped += verified.length - verified.filter(item => 'verified' in item).length;
        current.total = result.total_count;
        current.page++;
        // GitHub Search serves at most 1,000 results per query.
        current.hasMore = result.items.length > 0 && current.checked < Math.min(result.total_count, 1000);
        setData({ ...current, status: 'ready', loadingMore: page < pages - 1 && current.hasMore });
      }
    } catch (error) {
      const failure = error instanceof SiteFailure ? error : new SiteFailure('unavailable', 'The catalog could not be loaded');
      setData({ ...current, status: current.cards.length ? 'ready' : 'error', loadingMore: false, error: failure });
    } finally {
      setData(previous => ({ ...previous, loadingMore: false }));
    }
  }, []);

  /** Verifies queued index entries with bounded concurrency; each result replaces or removes its listing. */
  const pump = useCallback(() => {
    const state = index.current;
    if (!state) return;
    while (state.active < concurrency && state.queue.length) {
      const entry = state.queue.shift()!;
      state.active++;
      void verifyEntry(entry, state.trust).then(result => {
        const current = progress.current;
        const key = listingKey(entry);
        current.checked++;
        if ('verified' in result) {
          current.cards = [...current.cards, result];
          current.listings = current.listings.map(item => listingKey(item) === key ? result : item);
        } else {
          current.skipped++;
          current.listings = current.listings.filter(item => listingKey(item) !== key);
        }
        publish();
      }).finally(() => {
        state.active--;
        pump();
      });
    }
  }, [publish]);

  const start = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setData(previous => ({ ...previous, status: 'loading', error: undefined }));
    try {
      const trust = await loadTrust();
      const catalog = await loadIndex().catch(() => undefined);
      if (catalog) {
        index.current = { trust, started: new Set(), queue: [], active: 0 };
        progress.current = { ...initial, page: 1, status: 'ready', source: 'index', listings: catalog.entries.map(pendingFrom),
          total: catalog.entries.length, generatedAt: catalog.generatedAt };
        publish();
      } else {
        index.current = undefined;
        progress.current = { ...initial, page: 1, source: 'search', fallback: true, hasMore: true };
        await search(automaticPages);
      }
    } catch (error) {
      const failure = error instanceof SiteFailure ? error : new SiteFailure('unavailable', 'The catalog could not be loaded');
      progress.current = { ...initial, page: 1 };
      setData({ ...initial, status: 'error', error: failure });
    } finally {
      running.current = false;
    }
  }, [publish, search]);

  useEffect(() => { if (active && data.status === 'idle') void start(); }, [active, data.status, start]);

  /** Index mode: verifies the listings a page is about to show. Already started ones are skipped. */
  const verify = useCallback((items: Listing[]) => {
    const state = index.current;
    if (!state) return;
    for (const item of items) {
      const key = listingKey(item);
      if (isCard(item) || state.started.has(key)) continue;
      state.started.add(key);
      state.queue.push(item.entry);
    }
    pump();
  }, [pump]);

  const continueSearch = useCallback(() => {
    if (running.current || !progress.current.hasMore) return;
    running.current = true;
    void search(automaticPages).finally(() => { running.current = false; });
  }, [search]);
  const retry = useCallback(() => {
    if (progress.current.source === 'search' && progress.current.cards.length) continueSearch();
    else void start();
  }, [continueSearch, start]);
  const more = useCallback(() => { if (progress.current.source === 'search') continueSearch(); }, [continueSearch]);
  return { data, retry, more, verify };
}

/** User-facing explanation of a GitHub failure, with the time it clears when GitHub reports one. */
export function failureText(error: SiteFailure) {
  if (error.kind === 'rate-limited') {
    const minutes = error.retryAt ? Math.max(1, Math.ceil((error.retryAt - Date.now()) / 60_000)) : undefined;
    return `GitHub's request limit for this network is reached${minutes ? `; try again in about ${minutes} min` : '; try again later'}.`;
  }
  if (error.kind === 'offline') return 'You are offline.';
  if (error.kind === 'forbidden') return 'GitHub denied access.';
  if (error.kind === 'not-found') return 'Not found on GitHub.';
  return 'GitHub could not be reached.';
}

/** One line on where the results come from and what was skipped. */
export function catalogProgress(catalog: CatalogData) {
  if (catalog.source === 'index') {
    return `${catalog.cards.length} verified so far of ${catalog.total} listed in the catalog index; ${catalog.skipped} that failed verification skipped.`;
  }
  return `${catalog.fallback ? 'The catalog index is unavailable, so GitHub Search was used. ' : ''}${catalog.cards.length} verified among ${catalog.checked} GitHub candidates with the engiscroll topic checked; ${catalog.skipped} without a valid certificate skipped.`;
}
