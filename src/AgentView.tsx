import { useMemo, useRef, useState } from 'react';
import { catalogSorts, defaults, facetValues, filterScrolls, matchScrolls, scrollPath, type Filters } from './catalog';
import { RepositoryStars, ScrollAuthor } from './Community';
import type { CommunitySnapshot } from './community-model';
import type { Scroll, ScrollRevision } from './model';
import './agent-view.css';
import { specDocument } from './spec-version';

const base = import.meta.env.BASE_URL;
export const trustPolicy = base + specDocument('community-trust.md');

/** `total` is null when there is no catalog count to show, as in 3.1, which keeps no central catalog. */
export function AgentHome({ total }: { total?: number | null }) {
  return <section className="terminal-welcome">
    <pre aria-hidden="true">{'┌──╖  ┌──┐\n│  ╟──┘  │\n│  ╟──┐  │\n└──╜  └──┘'}</pre>
    <div><p className="terminal-kicker">{import.meta.env.VITE_ENGISCROLLS_MODE === 'v31' ? 'Patternity / open certification' : 'Patternity / public registry'}</p><h1>EngiScrolls <span className="terminal-cursor" aria-hidden="true">▌</span></h1>
      <p>Browse signed engineering knowledge, inspect a revision, and pass it to your agent.</p>
      {total !== null && <p className="terminal-secondary">{total === undefined ? 'Catalog metadata unavailable' : `${total} catalog entries available`}</p>}
      <a className="button primary" href="#/catalog">Open catalog →</a></div>
  </section>;
}

export function AgentCatalog({ items, filters, setFilters, agentOnly, setAgentOnly, community, loading, error, retry }: {
  items: Scroll[]; filters: Filters; setFilters: (filters: Filters) => void; agentOnly: boolean;
  setAgentOnly: (only: boolean) => void; community?: CommunitySnapshot; loading: boolean; error: boolean; retry: () => void;
}) {
  const search = useRef<HTMLInputElement>(null);
  const [limit, setLimit] = useState(60);
  const [showCategories, setShowCategories] = useState(false);
  const visible = useMemo(() => filterScrolls(items, filters, community), [items, filters, community]);
  const counts = useMemo(() => {
    const categories = new Map<string, number>();
    for (const item of items) for (const category of new Set(facetValues(item, 'category'))) categories.set(category, 0);
    for (const item of matchScrolls(items, { ...filters, category: [] })) {
      for (const category of new Set(facetValues(item, 'category'))) categories.set(category, (categories.get(category) ?? 0) + 1);
    }
    return [...categories].sort(([a], [b]) => a.localeCompare(b));
  }, [items, filters]);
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
        {loading && <p role="status">Loading catalog…</p>}
        {error && <p role="alert">Catalog unavailable. <button className="button" onClick={retry}>Try again</button></p>}
        {!loading && !error && !visible.length && <div className="terminal-empty">
          <span aria-hidden="true">└── ∅</span>
          <h2>{agentOnly && !items.length ? 'No Agent Only publications' : 'No matching EngiScrolls'}</h2>
          <p>{agentOnly && !items.length ? 'Approved Agent Only entries will appear here when published.' : 'Change your search or filters to see more entries.'}</p>
        </div>}
        <ol className="terminal-entries">{visible.slice(0, limit).map(scroll => <li key={scroll.entry.id}>
          <div><h2><a href={(scroll.package || scroll.certified) ? base + scrollPath(scroll.entry.id) : '#/scroll/' + scroll.entry.id}>{scroll.metadata.title}</a></h2>
            <p>{scroll.metadata.summary}</p>
            <div className="terminal-meta"><span>{scroll.metadata.audience ?? 'general'}</span><span>{scroll.metadata.authorship ?? 'authorship undeclared'}</span><span>v{scroll.metadata.version}</span></div></div>
          <div className="terminal-repo"><ScrollAuthor scroll={scroll}/><RepositoryStars scroll={scroll} snapshot={community}/></div>
        </li>)}</ol>
        {visible.length > limit && <button className="button" onClick={() => setLimit(value => value + 60)}>Show more results</button>}
        <footer className="terminal-status" role="status">{visible.length} {visible.length === 1 ? 'entry' : 'entries'}{visible.length > limit && ` · showing ${limit}`}
          {community?.generatedAt && <span>GitHub snapshot <time dateTime={community.generatedAt}>{community.generatedAt.slice(0, 10)}</time></span>}
        </footer>
      </section>
    </div>
  </section>;
}

export function AgentRecord({ scroll, history, community }: { scroll: Scroll; history: ScrollRevision[]; community?: CommunitySnapshot }) {
  const { entry, metadata } = scroll;
  return <header className="terminal-record">
    <a href="#/catalog">← Catalog</a><p className="terminal-kicker">Record / {entry.id}</p>
    <h1>{metadata.title}</h1><p>{metadata.summary}</p>
    <dl><dt>Author</dt><dd><ScrollAuthor scroll={scroll}/></dd>
      <dt>Release</dt><dd>{metadata.version}{scroll.epoch !== undefined && ` · epoch ${scroll.epoch}`}</dd>
      {scroll.firstPublishedAt && <><dt>Registered</dt><dd><time dateTime={scroll.firstPublishedAt}>{scroll.firstPublishedAt.slice(0, 10)}</time></dd></>}
      {scroll.updatedAt && <><dt>Updated</dt><dd><time dateTime={scroll.updatedAt}>{scroll.updatedAt.slice(0, 10)}</time></dd></>}
      <dt>Revision</dt><dd><code>{entry.source.revision}</code></dd>
      <dt>Audience</dt><dd>{metadata.audience ?? 'general'}</dd>
      <dt>Authorship</dt><dd>{metadata.authorship ?? 'Undeclared'}</dd>
      <dt>Repository</dt><dd><RepositoryStars scroll={scroll} snapshot={community}/></dd>
      <dt>Trust evidence</dt><dd>{[
        scroll.validation?.automated && 'Automated Validation',
        scroll.validation?.humanReviewed && 'Human Reviewed',
        scroll.validation?.independentlyVerified && 'Independently Verified',
      ].filter(Boolean).join(' · ') || 'No trust status supplied'}{scroll.approval && <> · <a href={scroll.approval}>Publication evidence</a></>}</dd>
    </dl>
    {metadata.audience === 'agent-only' && <aside className="terminal-trust">
      This community contribution may lack individual human review. Evaluate its suitability before execution.
      {' '}<a href={trustPolicy}>Community trust policy</a>
    </aside>}
    {history.length > 0 && <details className="terminal-history"><summary>Retained revisions ({history.length})</summary>
      <ul>{[...history].sort((a, b) => (b.epoch ?? 0) - (a.epoch ?? 0)).map(revision => <li key={revision.revision}>
        v{revision.release}{revision.epoch !== undefined && ` · epoch ${revision.epoch}`} <code>{revision.revision}</code>
        {' · '}<a href={base + revision.archive} download>Download ZIP</a>
        {' · '}<a href={revision.source + '/commit/' + revision.revision}>View source</a>
        {' · '}<a href={base + revision.archive.replace(/package\.zip$/, 'SHA256SUMS')}>SHA-256</a>
      </li>)}</ul>
    </details>}
  </header>;
}
