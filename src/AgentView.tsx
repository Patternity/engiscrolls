import { useEffect, useMemo, useRef, useState } from 'react';
import { cardPath, catalogSorts, defaults, facetValues, filterCards, matchCards, type Filters } from './catalog';
import type { CatalogData, Listing } from './useCatalog';
import { catalogProgress, failureText, isCard, listingKey } from './useCatalog';
import type { Card } from './v31/site';
import { sourceLinks } from './v31/site';
import './agent-view.css';
import { specDocument } from './spec-version';

const base = import.meta.env.BASE_URL;
export const trustPolicy = base + specDocument('community-trust.md');

export function AgentHome() {
  return <section className="terminal-welcome">
    <pre aria-hidden="true">{'┌──╖  ┌──┐\n│  ╟──┘  │\n│  ╟──┐  │\n└──╜  └──┘'}</pre>
    <div><p className="terminal-kicker">Patternity / open certification</p><h1>EngiScrolls <span className="terminal-cursor" aria-hidden="true">▌</span></h1>
      <p>Browse certified engineering knowledge, inspect a revision, and pass it to your agent.</p>
      <a className="button primary" href="#/catalog">Open catalog →</a></div>
  </section>;
}

export function AgentCatalog({ catalog, filters, setFilters, agentOnly, setAgentOnly, retry, more, verify }: {
  catalog: CatalogData; filters: Filters; setFilters: (filters: Filters) => void; agentOnly: boolean;
  setAgentOnly: (only: boolean) => void; retry: () => void; more: () => void; verify: (items: Listing[]) => void;
}) {
  const search = useRef<HTMLInputElement>(null);
  const [limit, setLimit] = useState(60);
  const [showCategories, setShowCategories] = useState(false);
  const items = useMemo(() => catalog.listings.filter(card => !agentOnly || card.meta.audience === 'agent-only'), [catalog.listings, agentOnly]);
  const visible = useMemo(() => filterCards(items, filters), [items, filters]);
  const shown = visible.slice(0, limit);
  const awaiting = shown.filter(item => !isCard(item)).map(listingKey).join();
  // Only the entries on screen are verified; the rest wait until they are shown.
  useEffect(() => { if (awaiting) verify(shown); }, [awaiting]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => {
    const categories = new Map<string, number>();
    for (const item of items) for (const category of new Set(facetValues(item, 'category'))) categories.set(category, 0);
    for (const item of matchCards(items, { ...filters, category: [] })) {
      for (const category of new Set(facetValues(item, 'category'))) categories.set(category, (categories.get(category) ?? 0) + 1);
    }
    return [...categories].sort(([a], [b]) => a.localeCompare(b));
  }, [items, filters]);
  const loading = catalog.status === 'idle' || catalog.status === 'loading';
  function update(next: Filters) { setLimit(60); setFilters(next); }
  return <section className="terminal-directory" onKeyDown={event => {
    if (event.key === '/' && !event.altKey && !event.ctrlKey && !event.metaKey &&
      !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLSelectElement)) {
      event.preventDefault();
      search.current?.focus();
    }
  }}>
    <header className="terminal-page-title"><p className="terminal-kicker">Directory / catalog</p><h1>EngiScroll catalog</h1></header>
    <div className="terminal-toolbar">
      <label>Search catalog<input ref={search} type="search" value={filters.query} onChange={event => update({ ...filters, query: event.target.value })} placeholder="Title, author, platform, or keyword"/></label>
      <label>Sort<select value={filters.sort} onChange={event => update({ ...filters, sort: event.target.value })}>
        {catalogSorts.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
    </div>
    <div className="terminal-browser">
      <aside className="terminal-facets" aria-label="Catalog filters">
        <fieldset><legend>Audience</legend>
          <label><input type="checkbox" checked={agentOnly} onChange={event => { setAgentOnly(event.target.checked); setLimit(60); }}/> Agent Only</label>
        </fieldset>
        <button type="button" className="button terminal-category-toggle" aria-controls="terminal-categories"
          aria-expanded={showCategories} onClick={() => setShowCategories(value => !value)}>Categories{filters.category.length ? ` (${filters.category.length})` : ''}</button>
        <fieldset id="terminal-categories" className={showCategories ? 'terminal-categories is-open' : 'terminal-categories'}><legend>Category</legend>
          {counts.map(([category, count]) => <label key={category}><input type="checkbox" checked={filters.category.includes(category)}
            onChange={event => update({ ...filters, category: event.target.checked ? [...filters.category, category] : filters.category.filter(value => value !== category) })}/>
            <span>{category}</span><small>{count}</small></label>)}
        </fieldset>
        <button className="button" onClick={() => { update({ ...defaults }); setAgentOnly(false); }}>Reset filters</button>
      </aside>
      <section className="terminal-results catalog-content" aria-label="Catalog results" tabIndex={0}>
        <div className="terminal-list-head"><span>Entry</span><span>Source repository</span></div>
        {loading && <p role="status">Verifying certificates…</p>}
        {catalog.error && <p role="alert">{failureText(catalog.error)} <button className="button" onClick={retry}>Try again</button></p>}
        {!loading && !catalog.error && !visible.length && <div className="terminal-empty">
          <span aria-hidden="true">└── ∅</span>
          <h2>{agentOnly && !items.length ? 'No Agent Only publications' : 'No matching EngiScrolls'}</h2>
          <p>{agentOnly && !items.length ? 'Certified Agent Only entries will appear here when published.' : 'Change your search or filters to see more entries.'}</p>
        </div>}
        <ol className="terminal-entries">{shown.map(card => !isCard(card)
          ? <li key={listingKey(card)} aria-busy="true"><div><p>Verifying certificate…</p></div></li>
          : <li key={listingKey(card)}>
          <div><h2><a href={cardPath(card)}>{card.meta.title}</a></h2>
            <p>{card.meta.summary}</p>
            <div className="terminal-meta"><span>{card.meta.audience}</span><span>{card.meta.authorship}</span><span>v{card.meta.version}</span></div></div>
          <div className="terminal-repo"><a href={`https://github.com/${card.fullName}`}>{card.fullName}</a><span>☆ {card.stars.toLocaleString('en')}</span></div>
        </li>)}</ol>
        {visible.length > limit && <button className="button" onClick={() => setLimit(value => value + 60)}>Show more results</button>}
        {catalog.hasMore && !loading && !catalog.loadingMore && <button className="button" onClick={more}>Check more GitHub candidates</button>}
        <footer className="terminal-status" role="status">{visible.length} {visible.length === 1 ? 'entry' : 'entries'}{visible.length > limit && ` · showing ${limit}`}
          <span>{catalogProgress(catalog)}</span>
        </footer>
      </section>
    </div>
  </section>;
}

export function AgentRecord({ card }: { card: Card }) {
  const { meta } = card;
  const { payload } = card.verified;
  return <header className="terminal-record">
    <a href="#/catalog">← Catalog</a><p className="terminal-kicker">Record / {card.fullName}</p>
    <h1>{meta.title}</h1><p>{meta.summary}</p>
    <dl><dt>Repository</dt><dd><a href={`https://github.com/${card.fullName}`}>{card.fullName}</a> · ☆ {card.stars.toLocaleString('en')}</dd>
      <dt>Release</dt><dd>{meta.version}</dd>
      <dt>Certified</dt><dd><time dateTime={payload.issuedAt}>{payload.issuedAt.slice(0, 10)}</time></dd>
      <dt>Revision</dt><dd><a href={sourceLinks(card).commit}><code>{payload.revision}</code></a></dd>
      <dt>Audience</dt><dd>{meta.audience}</dd>
      <dt>Authorship</dt><dd>{meta.authorship}</dd>
      <dt>Trust evidence</dt><dd>Automated Validation{payload.warnings.length ? ' · screening notes: ' + payload.warnings.join(', ') : ''}</dd>
    </dl>
    {meta.audience === 'agent-only' && <aside className="terminal-trust">
      This community contribution may lack individual human review. Evaluate its suitability before execution.
      {' '}<a href={trustPolicy}>Community trust policy</a>
    </aside>}
  </header>;
}
