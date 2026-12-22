import { useCallback, useEffect, useRef, useState } from 'react';
import { loadTrust, searchPage, verifyAll, SiteFailure, type Card } from './v31/site';

/** Progress of the browser-side catalog: GitHub candidates are only shown after their certificate verifies. */
export interface CatalogData {
  status: 'idle' | 'loading' | 'ready' | 'error';
  cards: Card[];
  checked: number;
  skipped: number;
  total: number;
  hasMore: boolean;
  loadingMore: boolean;
  error?: SiteFailure;
}

/** Search pages loaded without asking; each page is one Search request (anonymous limit: 10 per minute). */
const automaticPages = 5;
const initial: CatalogData = { status: 'idle', cards: [], checked: 0, skipped: 0, total: 0, hasMore: true, loadingMore: false };

export function useCatalog(active: boolean) {
  const [data, setData] = useState<CatalogData>(initial);
  const progress = useRef({ ...initial, page: 1 });
  const running = useRef(false);

  const load = useCallback(async (pages: number) => {
    if (running.current || !progress.current.hasMore) return;
    running.current = true;
    const current = progress.current;
    setData(previous => ({ ...previous, status: previous.cards.length ? 'ready' : 'loading', loadingMore: true, error: undefined }));
    try {
      const trust = await loadTrust();
      for (let index = 0; index < pages && current.hasMore; index++) {
        const result = await searchPage('', current.page);
        const verified = await verifyAll(result.items, trust);
        const known = new Set(current.cards.map(card => card.repositoryId));
        const cards = verified.filter((item): item is Card => 'verified' in item && !known.has(item.repositoryId));
        current.cards = [...current.cards, ...cards];
        current.checked += result.items.length;
        current.skipped += verified.length - verified.filter(item => 'verified' in item).length;
        current.total = result.total_count;
        current.page++;
        // GitHub Search serves at most 1,000 results per query.
        current.hasMore = result.items.length > 0 && current.checked < Math.min(result.total_count, 1000);
        setData({ ...current, status: 'ready', loadingMore: index < pages - 1 && current.hasMore });
      }
    } catch (error) {
      const failure = error instanceof SiteFailure ? error : new SiteFailure('unavailable', 'The catalog could not be loaded');
      setData({ ...current, status: current.cards.length ? 'ready' : 'error', loadingMore: false, error: failure });
    } finally {
      running.current = false;
      setData(previous => ({ ...previous, loadingMore: false }));
    }
  }, []);

  useEffect(() => { if (active && data.status === 'idle') void load(automaticPages); }, [active, data.status, load]);

  const retry = useCallback(() => {
    if (!progress.current.cards.length) progress.current = { ...initial, page: 1 };
    void load(automaticPages);
  }, [load]);
  const more = useCallback(() => void load(automaticPages), [load]);
  return { data, retry, more };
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
