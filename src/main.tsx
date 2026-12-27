import { createRoot } from 'react-dom/client';
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import Markdown from 'react-markdown';
import { cardPath, catalogSorts, defaults, facetValues, filterCards, initialCategories, matchCards, onboardingPage, registry,
  safeLink, type Facet, type Filters } from './catalog';
import packageSpec from '../specification/v2/README.md?raw';
import { AgentCatalog, AgentHome, AgentRecord } from './AgentView';
import { AgentModeRobot } from './AgentModeRobot';
import { MicroBotPreview, useCatalogMicroBots, useMicroBots } from './MicroBots';
import { PageHeading } from './PageHeading';
import { useEngineeringGrid } from './useEngineeringGrid';
import { useCatalogHero } from './useCatalogHero';
import { catalogProgress, failureText, isCard, listingKey, useCatalog, type CatalogData, type Listing } from './useCatalog';
import { legacyAddresses } from './legacy-addresses';
import { copyForAgent, resolveLocator, SiteFailure, type Card } from './v31/site';
import { parseLocator } from './v31/core';
import './style.css';
import { currentSpecVersion, specReleases, specVersions } from './spec-version';
import { designCredit } from './credits';

const base = import.meta.env.BASE_URL;
const PackageDetail = lazy(() => import('./PackageDetail'));
const Submit = lazy(() => import('./v31/views').then(module => ({ default: module.Submit31 })));
const contribution = 'https://github.com/Patternity/engineering-scroll-authoring/blob/main/references/CERTIFICATION.md';
const routes = [['/', 'Home'], ['/catalog', 'Catalog'], ['/specification', 'Specification'], ['/about', 'About']];
const currentRoute = () => {
  const path = window.location.pathname.slice(new URL(document.baseURI).pathname.length);
  return window.location.hash.slice(1) || (path.startsWith('scroll/') ? '/' + path.replace(/\/$/, '') : '/');
};

/** Pins the certificate commit and copies the agent instructions for one certified scroll. */
function CopyForAgent({ card }: { card: Card }) {
  const [message, setMessage] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(await copyForAgent(card));
      setMessage('Copied');
    } catch (error) {
      setMessage(error instanceof SiteFailure ? (error.kind === 'invalid' ? error.message : failureText(error)) : 'Clipboard unavailable. Open the scroll page.');
    }
  }
  return <span className="copy"><button onClick={copy} className="button">Copy for Agent</button><span role="status">{message}</span></span>;
}

const stars = (count: number) => `☆ ${count.toLocaleString('en')} repository ${count === 1 ? 'star' : 'stars'}`;

function Home() {
  const grid = useEngineeringGrid();
  const microbots = useMicroBots(grid);

  return <>
    <section className="hero engineering-grid" ref={grid}>
      <div className="hero-text">
        <p className="eyebrow">Patternity · Open certification</p>
        <h1 data-microbot-site="hero-heading">Engineering knowledge<br/>built to be reused.</h1>
        <p className="lead">EngiScrolls certifies reusable engineering knowledge for AI agents, published in its authors’ own GitHub repositories.</p>
        <div className="actions"><a className="button primary" href="#/catalog">Explore EngiScrolls <span aria-hidden="true">→</span></a><a className="button" href="#/submit" data-microbot-site="hero-submit-edge">Submit an EngiScroll</a></div>
      </div>
      <div className="blueprint" aria-hidden="true">
        <span className="microbot-rail" data-microbot-site="blueprint-rail"/>
        <div className="diagram"><span className="corner top-left"/><span className="corner top-right"/><span className="corner bottom-left"/><span className="corner bottom-right"/><img src={base + 'mark.svg'} alt=""/><span className="diagram-axis axis-x"/><span className="diagram-axis axis-y"/></div>
        <div className="diagram-caption"><span>EngiScroll</span><span>Spec {currentSpecVersion}</span></div>
      </div>
    </section>
    {import.meta.env.DEV && microbots.preview && <MicroBotPreview instance={microbots.instance}/>}
    <section className="home-guide" aria-label="Using EngiScrolls">
      <article><span className="eyebrow">The artifact</span><h2>One task, a complete brief</h2><p>A scroll captures the objective, scope, method and acceptance criteria for a specific engineering task.</p></article>
      <article><span className="eyebrow">In your workspace</span><h2>Bring your own agent</h2><p>Review the scroll, copy it for your agent or open its certified source, then work with your own inputs and permissions.</p></article>
      <article><span className="eyebrow">The publication process</span><h2>Every revision is deliberate</h2><p>Authors own the source and request each revision explicitly. Automated validation checks that exact commit and delivers its certificate to the author’s repository as one pull request.</p><a href={contribution}>Read the certification guide →</a></article>
    </section>
  </>;
}

function CatalogPage({ catalog, retry, more, verify, filters, setFilters, restoredOffset, header }: {
  header: React.RefObject<HTMLElement | null>;
  restoredOffset: number;
  catalog: CatalogData; retry: () => void; more: () => void; verify: (items: Listing[]) => void;
  filters: Filters; setFilters: Dispatch<SetStateAction<Filters>>;
}) {
  const grid = useEngineeringGrid();
  const hero = useCatalogHero(restoredOffset);
  useCatalogMicroBots(header, hero.compact);
  const searchRow = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (hero.hidden && searchRow.current?.contains(document.activeElement)) {
      hero.results.current?.focus({ preventScroll: true });
    }
  }, [hero.hidden, hero.results]);
  const [expanded, setExpanded] = useState<Facet[]>([]);
  const [resultLimit, setResultLimit] = useState(60);
  const items = catalog.listings.filter(card => card.meta.audience === 'general');
  const visible = filterCards(items, filters);
  const shown = visible.slice(0, resultLimit);
  const awaiting = shown.filter(item => !isCard(item)).map(listingKey).join();
  // Only the listings on screen are verified; the rest wait until they are shown.
  useEffect(() => { if (awaiting) verify(shown); }, [awaiting]); // eslint-disable-line react-hooks/exhaustive-deps
  const loading = catalog.status === 'idle' || catalog.status === 'loading';
  const groups: { key: Facet; label: string; options: string[] }[] = [
    { key: 'type', label: 'EngiScroll type', options: ['Implementation', 'Hardware integration', 'Troubleshooting', 'Research', 'Investigation', 'Configuration', 'Software integration', 'Auditing'] },
    { key: 'platform', label: 'Platform', options: items.flatMap(item => facetValues(item, 'platform')) },
    { key: 'difficulty', label: 'Difficulty', options: ['Beginner', 'Intermediate', 'Advanced'] },
    { key: 'category', label: 'Category', options: [...initialCategories, ...items.flatMap(item => facetValues(item, 'category'))] },
  ];
  function update(key: 'query' | 'sort', value: string) { setFilters(previous => ({ ...previous, [key]: value })); }
  function toggle(key: Facet, value: string) {
    setFilters(previous => ({
      ...previous,
      [key]: previous[key].includes(value) ? previous[key].filter(item => item !== value) : [...previous[key], value],
    }));
  }
  return <>
    <section className="catalog-intro engineering-grid" data-compact={hero.compact} data-hidden={hero.hidden} ref={grid}>
      <div className="catalog-presentation">
        <div className="catalog-title">
          <PageHeading label="Discovery" embedded>EngiScroll catalog</PageHeading>
          <p>Find a certified revision for your engineering task.</p>
        </div>
      </div>
      <div ref={searchRow} className="catalog-toolbar">
        <div className="catalog-search">
          <h1 className="catalog-toolbar-title">EngiScroll catalog</h1>
          <label>Search catalog<input type="search" value={filters.query} onChange={event => update('query', event.target.value)} placeholder="Title, author, platform, or keyword"/></label>
          <label>Sort<select value={filters.sort} onChange={event => update('sort', event.target.value)}>{catalogSorts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>
      </div>
    </section>
    <div className="catalog-layout">
      <aside className="filters" aria-label="Catalog filters" tabIndex={0}>
        {groups.map(({ key, label, options }) => {
          const values = [...new Set(options)];
          const matches = matchCards(items, { ...filters, [key]: [] });
          const counts = new Map<string, number>();
          const totals = new Map<string, number>();
          for (const item of items) {
            for (const value of new Set(facetValues(item, key))) totals.set(value, (totals.get(value) ?? 0) + 1);
          }
          for (const item of matches) {
            for (const value of new Set(facetValues(item, key))) counts.set(value, (counts.get(value) ?? 0) + 1);
          }
          if (key === 'category' || key === 'platform') {
            values.sort((a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0) || a.localeCompare(b));
          }
          const open = expanded.includes(key);
          const shown = values.filter((value, index) => open || index < 4 || filters[key].includes(value));
          if (!values.length) return null;
          return <fieldset key={key} className="facet">
            <legend>{label}</legend>
            <div className="facet-options" id={'filter-' + key}>
              {shown.map(value => <label key={value} className="facet-option">
                <input type="checkbox" checked={filters[key].includes(value)} onChange={() => toggle(key, value)}/>
                <span>{value}</span><span className="facet-count" aria-hidden="true">{counts.get(value) ?? 0}</span>
              </label>)}
            </div>
            {(open || shown.length < values.length) &&
              <button type="button" className="facet-more" aria-controls={'filter-' + key} aria-expanded={open}
                onClick={() => setExpanded(current => open ? current.filter(item => item !== key) : [...current, key])}>
                {open ? 'Show fewer' : `Show ${values.length - shown.length} more`}
              </button>}
          </fieldset>;
        })}
      </aside>
      <section ref={hero.results} className="catalog-content" aria-label="Catalog results" tabIndex={0}>
        <div className="catalog-summary">
          {!loading && <p role="status">{visible.length} {visible.length === 1 ? 'EngiScroll' : 'EngiScrolls'}</p>}
          <button className="button" onClick={() => { setFilters(defaults); setExpanded([]); }}>Reset filters</button>
        </div>
    {loading && <p role="status">Verifying certificates…</p>}
    {catalog.error && <div className="notice" role="alert"><p>{failureText(catalog.error)}</p><button className="button" onClick={retry}>Try again</button></div>}
    {!loading && !catalog.error && !visible.length && <section className="notice"><h2>{items.length ? 'No matching EngiScrolls' : 'No certified EngiScrolls yet'}</h2><p>{items.length ? 'Change or reset your filters to see more entries.' : <>The first certified EngiScroll will appear here. <a href="#/submit">Submit yours</a>.</>}</p></section>}
    <div className="results catalog-results">{shown.map(card => !isCard(card)
      ? <article key={listingKey(card)} className="result result-pending" aria-busy="true"><p className="muted">Verifying certificate…</p></article>
      : <article key={listingKey(card)} className="result">
      <div className="catalog-card-heading">
        <div>
          <p className="eyebrow">{card.meta.type} · v{card.meta.version}</p>
          <h2><a href={cardPath(card)}>{card.meta.title}</a></h2>
        </div>
        <CopyForAgent card={card}/>
      </div>
      <p>{card.meta.summary}</p><p className="muted catalog-author"><a href={`https://github.com/${card.fullName}`}>{card.fullName}</a> · {stars(card.stars)}</p>
      <div className="tags">
        {card.meta.categories.map(tag => <span className="category" key={tag}>{tag}</span>)}
        {card.meta.tags.map(tag => <span key={tag}>{tag}</span>)}
        {card.meta.platforms.map(platform => <span className="platform" key={platform}>{platform}</span>)}
        {card.meta.difficulty && <span className="difficulty">{card.meta.difficulty}</span>}
      </div>
      <p className="muted catalog-status">Certificate verified · Automated Validation{card.verified.payload.warnings.length ? ' · screening notes: ' + card.verified.payload.warnings.join(', ') : ''}</p>
    </article>)}</div>
    {visible.length > resultLimit && <button className="button catalog-more" onClick={() => setResultLimit(limit => limit + 60)}>Show more results</button>}
    {catalog.hasMore && !loading && !catalog.loadingMore && <button className="button catalog-more" onClick={more}>Check more GitHub candidates</button>}
    {!loading && <p className="muted catalog-progress">{catalogProgress(catalog)}
      Automated Validation checked the source revision, files, schemas, limits and policy. No person reviewed it; it does not establish correctness, safety or authorship.</p>}
      </section>
    </div>
  </>;
}

function Document({ children, revisionRoot }: { children: string; revisionRoot?: string }) {
  return <div className="document"><Markdown skipHtml urlTransform={url => safeLink(url, revisionRoot)} components={{
    img: ({ alt }) => <span>{alt}</span>,
    a: ({ href, children: text }) => href ? <a href={href} rel="noreferrer">{text}</a> : <span>{text}</span>,
  }}>{children}</Markdown></div>;
}

/** One certified scroll, addressed by repository ID (and package root or pinned certificate commit). */
function ScrollPage({ route, cards, agent, switchMode }: { route: string; cards: Card[]; agent: boolean; switchMode: () => void }) {
  const [state, setState] = useState<{ route?: string; card?: Card; error?: string }>({});
  useEffect(() => {
    const locator = parseLocator(route.slice(1));
    if (!locator) { setState({ route, error: 'This address is not a valid EngiScroll address.' }); return; }
    // Index cards carry a repository name from the index, so their page resolves the repository by ID again.
    const known = !locator.certificateCommit && cards.find(card => card.repositoryId === locator.repositoryId && card.packageRoot === locator.packageRoot && !card.listedBy);
    if (known) { setState({ route, card: known }); return; }
    const controller = new AbortController();
    setState({ route });
    resolveLocator(locator, controller.signal).then(card => setState({ route, card }), error => {
      if (controller.signal.aborted) return;
      setState({ route, error: error instanceof SiteFailure && error.kind !== 'invalid' && error.kind !== 'not-found' ? failureText(error)
        : 'This repository has no valid EngiScroll certificate at this address.' });
    });
    return () => controller.abort();
  }, [route]); // eslint-disable-line react-hooks/exhaustive-deps
  const back = <a href="#/catalog">← Back to catalog</a>;
  if (state.route !== route || (!state.card && !state.error)) return <div className="notice" role="status">Verifying certificate… {back}</div>;
  if (state.error || !state.card) return <div className="notice"><h1>EngiScroll not found</h1><p>{state.error}</p>{back}</div>;
  const card = state.card;
  const { meta } = card;
  if (card.verified.restrictions.length) return <div className="notice" role="alert"><h1>{meta.title}</h1>
    <p>This EngiScroll is restricted: {card.verified.restrictions.map(item => item.kind).join(', ')}. It cannot be used.</p>{back}</div>;
  if (!agent && meta.audience === 'agent-only') return <>
    <PageHeading label="Discovery">Agent Only EngiScroll</PageHeading>
    <div className="notice"><p>Open this publication in Agent Mode.</p>
      <button className="button primary" onClick={switchMode}>Switch to Agent Mode</button></div>
  </>;
  return <>
    {agent ? <AgentRecord card={card}/> : <PageHeading label={meta.type + ' · v' + meta.version + (meta.audience === 'agent-only' ? ' · Agent Only' : '')} back={back}
      description={<><p className="lead">{meta.summary}</p><p><a href={`https://github.com/${card.fullName}`}>{card.fullName}</a> · {stars(card.stars)}</p></>}>{meta.title}</PageHeading>}
    <Suspense fallback={<p role="status">Loading package…</p>}>
      <PackageDetail key={card.repositoryId + card.verified.payload.certificateId} card={card} agent={agent}/>
    </Suspense>
  </>;
}

function Specification() {
  return <>
    <PageHeading label="Format documentation">EngiScroll Specification</PageHeading>
    {specVersions.map(version => {
      const release = specReleases[version];
      return <div className="panel" key={version}><h2>Version {version}</h2>
        <p>{release.summary}</p>
        <div className="actions"><a href={base + `specification/${version}/README.md`}>Read version {version}</a>
        <a href={base + `schemas/manifest/${version}/schema.json`}>Manifest schema</a>
        {Object.entries(release.documents).filter(([, label]) => label).map(([file, label]) => <a key={file} href={base + `specification/${version}/${file}`}>{label}</a>)}
        {release.embedded && <a href={onboardingPage}>Open EngiScroll Onboarding</a>}</div>
        {release.embedded && <details><summary>Read the specification</summary><Document>{packageSpec.replace(/^# .*\n+/, '')}</Document></details>}
      </div>;
    })}
  </>;
}

/** Replaces the current address without adding a history entry. */
function Redirect({ to }: { to: string }) {
  useEffect(() => { location.replace(to); }, [to]);
  return <p role="status">Opening…</p>;
}

function About() {
  return <>
    <PageHeading label="Patternity">About EngiScrolls</PageHeading>
    <div className="panel document"><p>EngiScrolls makes reusable engineering knowledge discoverable and inspectable by people and AI coding agents.</p>
      <h2>Ownership and moderation</h2><p>Authors publish in their own repositories and keep control of their work. Each certified revision is an exact commit that
        the repository’s owner or an administrator requested; a signature by the author is recorded when present. Automated validation checks it and delivers a certificate to the author’s repository as one pull request, which the author decides to merge.
        No maintainer approves publication and there is no central registry. Moderators act only by exception: they can reject a request, revoke a certificate
        or suspend a repository through the signed public trust snapshot.</p>
      <h2>Open source</h2><p>The EngiScrolls software, specification and templates are available under the MIT license. Each scroll declares its own license.</p>
      <h2>Patternity</h2><p>EngiScrolls is a project of <a href="https://github.com/Patternity">Patternity</a>. See the public <a href="https://github.com/Patternity/meta">Patternity meta repository</a> and the <a href={registry}>EngiScrolls source</a>.</p>
      <h2>Get involved</h2><p><a href="#/submit">Submit a scroll</a>, open a <a href={registry + '/issues'}>public issue</a>, or <a href={registry + '/security/advisories/new'}>report a vulnerability privately</a>.</p>
    </div>
  </>;
}

type ScrollPosition = { page: number; catalog: number };

function App() {
  const [navigation, setNavigation] = useState(() => ({ route: currentRoute(), position: undefined as ScrollPosition | undefined }));
  const { route } = navigation;
  const main = useRef<HTMLElement>(null);
  const [mode, setMode] = useState<'human' | 'agent'>(() => {
    try { return localStorage.getItem('engiscrolls-mode') === 'agent' ? 'agent' : 'human'; }
    catch { return 'human'; }
  });
  const [filters, setFilters] = useState(defaults);
  const [agentOnly, setAgentOnly] = useState(false);
  const agent = mode === 'agent';
  const { data: catalog, retry, more, verify } = useCatalog(route === '/catalog');
  const focusModeSwitch = useRef(false);
  const humanHeader = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const root = document.getElementById('root');
    root?.classList.toggle('agent-mode', agent);
    if (focusModeSwitch.current) {
      root?.querySelector<HTMLButtonElement>('.mode-switch')?.focus({ preventScroll: true });
      focusModeSwitch.current = false;
    }
  }, [agent]);
  function switchMode() {
    const next = agent ? 'human' : 'agent';
    focusModeSwitch.current = true;
    setMode(next);
    if (next === 'human') {
      setAgentOnly(false);
      const categories = new Set([...initialCategories, ...catalog.listings.filter(card => card.meta.audience === 'general').flatMap(card => facetValues(card, 'category'))]);
      setFilters(previous => ({ ...previous, category: previous.category.filter(value => categories.has(value)) }));
    } else {
      setFilters(previous => ({ ...previous, platform: [], difficulty: [], type: [] }));
    }
    try { localStorage.setItem('engiscrolls-mode', next); } catch { /* Storage is optional. */ }
  }
  const legacyId = route.startsWith('/scroll/') ? route.slice('/scroll/'.length) : '';
  const navigationLinks = <nav aria-label="Main navigation">{routes.map(([path, label]) => <a key={path} href={'#' + path}
    aria-current={route === path || (path === '/catalog' && route.startsWith('/s/')) ? 'page' : undefined}>{label}</a>)}</nav>;
  const firstNavigation = useRef(navigation);
  useEffect(() => {
    const restoration = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';

    const positions = new Map<string, ScrollPosition>();
    function entryKey(): string {
      const current = window.history.state?.engiscrollsEntry;
      if (typeof current === 'string') return current;
      const key = crypto.randomUUID();
      window.history.replaceState({ ...window.history.state, engiscrollsEntry: key }, '');
      return key;
    }

    let currentEntry = entryKey();
    function routeChange() {
      positions.set(currentEntry, {
        page: window.scrollY,
        catalog: main.current?.querySelector('.catalog-content')?.scrollTop ?? 0,
      });
      currentEntry = entryKey();
      setNavigation({ route: currentRoute(), position: positions.get(currentEntry) });
    }
    window.addEventListener('hashchange', routeChange);
    return () => {
      window.removeEventListener('hashchange', routeChange);
      window.history.scrollRestoration = restoration;
    };
  }, []);
  useLayoutEffect(() => {
    if (firstNavigation.current === navigation) return;
    main.current?.focus({ preventScroll: true });
    window.scrollTo(0, navigation.position?.page ?? 0);
    main.current?.querySelector('.catalog-content')?.scrollTo(0, navigation.position?.catalog ?? 0);
  }, [navigation]);
  return <>
    <a className="skip" href="#main-content" onClick={event => { event.preventDefault(); main.current?.focus(); }}>Skip to content</a>
    {agent ? <header className="terminal-header"><div className="shell">
      <a className="terminal-brand" href="#/"><span aria-hidden="true">⌘ </span>EngiScrolls</a>
      {navigationLinks}
      {route !== '/submit' && <a href="#/submit">Submit ↗</a>}
      <button className="button mode-switch" onClick={switchMode}>Human Mode</button>
    </div></header> : <header ref={humanHeader} className="site-header"><div className="shell nav">
      <div className="brand-lockup">
        <a className="brand" href="#/"><img src={base + 'mark.svg'} alt=""/><span className="brand-wordmark">EngiScrolls</span></a>
        <AgentModeRobot onActivate={switchMode}/>
      </div>
      {navigationLinks}
      {route !== '/submit' && <a className="button nav-submit" href="#/submit" aria-label="Submit" title="Submit an EngiScroll" data-microbot-site="catalog-submit"><span className="nav-submit-label">Submit</span><span aria-hidden="true">↗</span></a>}
    </div></header>}
    <main className="shell main" id="main-content" tabIndex={-1} ref={main}>
      {route === '/' ? (agent ? <AgentHome/> : <Home/>)
        : route === '/catalog' ? (agent
          ? <AgentCatalog catalog={catalog} filters={filters} setFilters={setFilters} agentOnly={agentOnly} setAgentOnly={setAgentOnly} retry={retry} more={more} verify={verify}/>
          : <CatalogPage header={humanHeader} restoredOffset={navigation.position?.catalog ?? 0} catalog={catalog} filters={filters} setFilters={setFilters} retry={retry} more={more} verify={verify}/>)
        : route.startsWith('/s/') ? <ScrollPage route={route} cards={catalog.cards} agent={agent} switchMode={switchMode}/>
        : legacyId && legacyAddresses[legacyId] ? <Redirect to={'#/s/' + legacyAddresses[legacyId]}/>
        : route === '/community' || route.startsWith('/authors/') ? <Redirect to="#/catalog"/>
        : route === '/submit' ? <Suspense fallback={<p role="status">Loading…</p>}><Submit/></Suspense>
        : route === '/specification' ? <Specification/>
        : route === '/about' ? <About/> : <div className="notice"><h1>Page not found</h1><a href="#/">Return home</a></div>}
    </main>
    <footer className={agent ? "terminal-footer" : undefined}><div className="shell footer"><span>EngiScrolls · A project of <a href="https://github.com/Patternity">Patternity</a>{designCredit && <> · Design by <a href={designCredit.url}>{designCredit.author}</a></>}</span><a href={registry}>GitHub repository ↗</a></div></footer>
  </>;
}

createRoot(document.getElementById('root')!).render(<App/>);
