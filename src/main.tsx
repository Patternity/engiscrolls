import { createRoot } from 'react-dom/client';
import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type Dispatch, type SetStateAction } from 'react';
import Markdown from 'react-markdown';
import { AuthorProfile, CommunityProjects, RepositoryStars, ScrollAuthor, ScrollCommunity, useCommunity } from './Community';
import type { CommunitySnapshot } from './community-model';
import { catalogSorts, defaults, download, facetValues, filterScrolls, matchScrolls, safeLink, scrollPath, type Facet, type Filters } from './catalog';
import type { SourceInput } from './submit';
import { mergeCertifiedCatalog, certifiedSource, fetchCertifiedCatalog, type CertifiedCard } from './certified-catalog';
import { agentPrompt, onboardingId } from './resolution';
import { approvalLabel, catalogForMode } from './agent-catalog';
import { initialCategories, registry, type Catalog, type Entry, type Scroll, type ScrollRevision } from './model';
import spec from '../specification/README.md?raw';
import packageSpec from '../specification/v2/README.md?raw';
import scrollTemplate from '../specification/SCROLL.template.md?raw';
import metadataTemplate from '../specification/scroll.template.json?raw';
import metadataSchema from '../schemas/scroll-metadata.schema.json?raw';
import { AgentCatalog, AgentHome, AgentRecord } from './AgentView';
import { AgentModeRobot } from './AgentModeRobot';
import { MicroBotPreview, useCatalogMicroBots, useMicroBots } from './MicroBots';
import { PageHeading } from './PageHeading';
import { useEngineeringGrid } from './useEngineeringGrid';
import { useCatalogHero } from './useCatalogHero';
import './style.css';
import { currentSpecVersion, specReleases, specVersions } from './spec-version';

const base = import.meta.env.BASE_URL;
const PackageDetail = lazy(() => import('./PackageDetail'));
// EngiScrolls 3.1 is enabled explicitly at build time; its views load OpenPGP lazily.
const v31 = import.meta.env.VITE_ENGISCROLLS_MODE === 'v31';
const Catalog31 = lazy(() => import('./v31/views').then(module => ({ default: module.Catalog31 })));
const Submit31 = lazy(() => import('./v31/views').then(module => ({ default: module.Submit31 })));
const Detail31 = lazy(() => import('./v31/views').then(module => ({ default: module.Detail31 })));
const contribution = v31 ? 'https://github.com/Patternity/engineering-scroll-authoring/blob/main/references/CERTIFICATION.md' : registry + '/blob/main/CONTRIBUTING.md';
const routes = [['/', 'Home'], ['/catalog', 'Catalog'], ['/community', 'Community Projects'], ['/specification', 'Specification'], ['/about', 'About']];
const currentRoute = () => {
  const path = window.location.pathname.slice(new URL(document.baseURI).pathname.length);
  return window.location.hash.slice(1) || (path.startsWith('scroll/') ? '/' + path.replace(/\/$/, '') : '/');
};

function Copy({ value, label, primary = false }: { value: string; label: string; primary?: boolean }) {
  const [message, setMessage] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setMessage('Copied');
    } catch {
      setMessage('Clipboard unavailable. Use Download instead.');
    }
  }
  return <span className="copy"><button onClick={copy} className={primary ? "button primary" : "button"}>{label}</button><span role="status">{message}</span></span>;
}

function Home() {
  const grid = useEngineeringGrid();
  const microbots = useMicroBots(grid);

  return <>
    <section className="hero engineering-grid" ref={grid}>
      <div className="hero-text">
        <p className="eyebrow">{v31 ? 'Patternity · Open certification' : 'Patternity · Open registry'}</p>
        <h1 data-microbot-site="hero-heading">Engineering knowledge<br/>built to be reused.</h1>
        <p className="lead">{v31 ? 'EngiScrolls certifies reusable engineering knowledge for AI agents, published in its authors’ own GitHub repositories.'
          : 'EngiScrolls is a curated registry of reusable engineering knowledge for AI agents.'}</p>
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
      <article><span className="eyebrow">In your workspace</span><h2>Bring your own agent</h2><p>Review the scroll, copy it for your agent or {v31 ? 'open its certified source' : 'download the package'}, then work with your own inputs and permissions.</p></article>
      <article><span className="eyebrow">The publication process</span><h2>Every revision is deliberate</h2><p>{v31
        ? 'Authors own the source and sign each revision. Automated validation checks that exact commit and delivers its certificate to the author’s repository as one pull request.'
        : 'Authors own the source. Patternity maintainers review the exact signed revision before it appears in the registry.'}</p><a href={contribution}>{v31 ? 'Read the certification guide →' : 'Read the contribution guide →'}</a></article>
    </section>
  </>;
}

type CatalogState = { status: 'loading' | 'error' } | { status: 'ready'; data: Catalog };
function CatalogPage({ state, retry, community, filters, setFilters, restoredOffset, header }: {
  header: React.RefObject<HTMLElement | null>;
  restoredOffset: number;
  state: CatalogState; retry: () => void; community?: CommunitySnapshot;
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
  const items = state.status === 'ready' ? state.data.scrolls : [];
  const visible = filterScrolls(items, filters, community);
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
          <p>Find an approved revision for your engineering task.</p>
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
          const matches = matchScrolls(items, { ...filters, [key]: [] });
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
          {state.status === 'ready' && <p role="status">{visible.length} {visible.length === 1 ? 'EngiScroll' : 'EngiScrolls'}</p>}
          <button className="button" onClick={() => { setFilters(defaults); setExpanded([]); }}>Reset filters</button>
        </div>
    {state.status === 'ready' && state.data.certifiedExpiresAt && Date.parse(state.data.certifiedExpiresAt) <= Date.now() &&
      <p className="notice" role="status">The certified index is older than its trust snapshot. Agents must verify fresh trust before use.</p>}
    {state.status === 'loading' && <p role="status">Loading catalog…</p>}
    {state.status === 'error' && <div className="notice" role="alert"><p>The catalog could not be loaded.</p><button className="button" onClick={retry}>Try again</button></div>}
    {state.status === 'ready' && !visible.length && <section className="notice"><h2>{items.length ? 'No matching EngiScrolls' : 'The registry is open'}</h2><p>{items.length ? 'Change or reset your filters to see more entries.' : 'The first EngiScroll will appear here after its signed revision passes registry validation and maintainer review.'}</p>{!items.length && <a href="#/submit">Submit an EngiScroll →</a>}</section>}
    <div className="results catalog-results">{visible.slice(0, resultLimit).map(scroll => <article key={scroll.entry.id} className="result">
      <div className="catalog-card-heading">
        <div>
          <p className="eyebrow">{scroll.metadata.type} · v{scroll.metadata.version}</p>
          <h2><a href={(scroll.package || scroll.certified) ? base + scrollPath(scroll.entry.id) : '#/scroll/' + scroll.entry.id}>{scroll.metadata.title}</a></h2>
        </div>
        {(scroll.package || scroll.certified) && <Copy label="Copy for Agent" value={agentPrompt(scroll, document.baseURI)}/>}
      </div>
      <p>{scroll.metadata.summary}</p><p className="muted catalog-author"><ScrollAuthor scroll={scroll}/> <RepositoryStars scroll={scroll} snapshot={community}/></p>
      <div className="tags">
        {scroll.metadata.categories.map(tag => <span className="category" key={tag}>{tag}</span>)}
        {scroll.metadata.tags?.map(tag => <span key={tag}>{tag}</span>)}
        {scroll.metadata.platforms?.map(platform => <span className="platform" key={platform}>{platform}</span>)}
        {scroll.metadata.difficulty && <span className="difficulty">{scroll.metadata.difficulty}</span>}
      </div>
      <p className="muted catalog-status">{scroll.certified ? 'Certificate verified · ' + scroll.certified.level : 'GPG Signature Verified · Registry Validation Passed'}{scroll.approval && ' · ' + approvalLabel(scroll.approvalType)}</p>
    </article>)}</div>
    {visible.length > resultLimit && <button className="button catalog-more" onClick={() => setResultLimit(limit => limit + 60)}>Show more results</button>}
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

function CertifiedDetail({ card, scroll }: { card: CertifiedCard; scroll: Scroll }) {
  const [readme, setReadme] = useState<string>();
  const [failed, setFailed] = useState(false);
  const source = certifiedSource(card);
  useEffect(() => {
    if (!card.readmeSha256) return;
    const controller = new AbortController();
    fetch(source + 'README.md', { signal: controller.signal, redirect: 'error' }).then(async response => {
      if (!response.ok || !response.body) throw new Error('Source unavailable');
      const reader = response.body.getReader();
      const bytes = new Uint8Array(131072);
      let offset = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (offset + value.length > bytes.length) throw new Error('README exceeds size limit');
          bytes.set(value, offset);
          offset += value.length;
        }
      } finally { await reader.cancel(); }
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.subarray(0, offset)));
      if ([...digest].map(byte => byte.toString(16).padStart(2, '0')).join('') !== card.readmeSha256)
        throw new Error('Source README changed');
      if (!controller.signal.aborted) setReadme(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset)));
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [card.readmeSha256, source]);
  return <section className="panel">
    <div className="actions">
      <Copy label="Copy for Agent" value={agentPrompt(scroll, document.baseURI)} primary/>
      <a className="button" href={card.certificate}>Certificate</a>
      <a className="button" href={card.repository + '/tree/' + card.revision}>View Source</a>
      <a className="button" href={card.certificate.replace('https://raw.githubusercontent.com/', 'https://github.com/').replace(
        /^(https:\/\/github\.com\/[^/]+\/[^/]+)\//, '$1/tree/').replace(/\/current\.json$/, '')}>Certificate history</a>
    </div>
    <p>Certification: {card.level}. <a href={card.decision}>Decision evidence</a></p>
    {readme !== undefined ? <Document revisionRoot={source}>{readme}</Document> : failed
      ? <p role="status">The verified README could not be loaded.</p>
      : card.readmeSha256 && <p role="status">Loading certified README…</p>}
  </section>;
}

function Detail({ state, id, community, agent, restricted, switchMode }: {
  state: CatalogState; id: string; community?: CommunitySnapshot; agent: boolean; restricted: boolean; switchMode: () => void;
}) {
  if (state.status !== 'ready') return <div className="notice" role="status">{state.status === 'loading' ? 'Loading scroll…' : 'The catalog could not be loaded.'} <a href="#/catalog">Back to catalog</a></div>;
  const scroll = state.data.scrolls.find(item => item.entry.id === id);
  if (!scroll && restricted) return <>
    <PageHeading label="Discovery">Agent Only EngiScroll</PageHeading>
    <div className="notice"><p>Open this publication in Agent Mode.</p>
      <button className="button primary" onClick={switchMode}>Switch to Agent Mode</button></div>
  </>;
  if (!scroll) return <div className="notice"><h1>EngiScroll not found</h1><p>This identifier has no published revision in the catalog.</p><a href="#/catalog">Back to catalog</a></div>;
  const { entry, metadata: m } = scroll;
  const history: ScrollRevision[] = state.data.history?.filter(item => item.id === entry.id) ?? [];
  const terminalRecord = agent && <AgentRecord scroll={scroll} history={history} community={community}/>;
  const social = <ScrollCommunity scroll={scroll} scrolls={state.data.scrolls} snapshot={community}/>;
  if (entry.schemaVersion === 2) return <>
    {terminalRecord || <PageHeading label={m.type + ' · v' + m.version} back={<a href="#/catalog">← Back to catalog</a>}
      description={<><p className="lead">{m.summary}</p><p><ScrollAuthor scroll={scroll}/> <RepositoryStars scroll={scroll} snapshot={community}/></p></>}>{m.title}</PageHeading>}
    <Suspense fallback={<p role="status">Loading package…</p>}>
      {scroll.certified && !scroll.package && <CertifiedDetail key={scroll.certified.revision} card={scroll.certified} scroll={scroll}/>}
      {scroll.package ? <PackageDetail key={scroll.entry.id} scroll={scroll} agent={agent}/> :
        !scroll.certified && <p role="alert">Package unavailable.</p>}
    </Suspense>
    {social}
  </>;
  const source = entry.source;
  const revision = source.repository + '/commit/' + source.revision;
  const root = source.repository + '/blob/' + source.revision + '/';
  const info: [string, string[] | undefined][] = [
    ['Categories', m.categories], ['Tags', m.tags], ['Difficulty', m.difficulty ? [m.difficulty] : undefined],
    ['Supported platforms', m.platforms], ['Prerequisites', m.prerequisites], ['Hardware', m.hardware], ['Software', m.software],
    ['Agent environments', m.agentEnvironments], ['Required permissions', m.permissions], ['Expected deliverables', m.deliverables],
    ['Known limitations', m.limitations], ['Author validation claims', m.validationClaims],
  ];
  return <>
    {terminalRecord || <PageHeading label={m.type + ' · v' + m.version} back={<a href="#/catalog">← Back to catalog</a>}
      description={<><p className="lead">{m.description || m.summary}</p>
        <p><ScrollAuthor scroll={scroll}/> <RepositoryStars scroll={scroll} snapshot={community}/></p></>}>{m.title}</PageHeading>}
    <div className="actions">
      <Copy label="Copy EngiScroll" value={scroll.markdown}/>
      <button className="button" onClick={() => download(m.id + '.md', scroll.markdown)}>Download EngiScroll</button>
      <a className="button" href={source.repository}>View Source Repository</a>
      <a className="button" href={revision}>View Approved Revision</a>
    </div>
    <section className="panel"><h2>Revision and evidence</h2>
      <dl><dt>Commit</dt><dd><code>{source.revision}</code></dd><dt>Content SHA-256</dt><dd><code>{scroll.sha256}</code></dd>
        <dt>License</dt><dd>{m.license}</dd>{m.maturity && <><dt>Author-declared maturity</dt><dd>{m.maturity}</dd></>}
        <dt>GPG Signature Verified</dt><dd>OpenPGP signing key <code>{scroll.signer}</code> is authorized for the approved source.</dd>
        <dt>Registry Validation Passed</dt><dd>Repository identity, pinned paths and required structure were checked.</dd>
        {scroll.approval && <><dt>Moderation</dt><dd><a href={scroll.approval}>{approvalLabel(scroll.approvalType)}</a></dd></>}
        {info.filter(([, values]) => values?.length).map(([label, values]) => <div key={label} className="definition"><dt>{label}</dt><dd>{values?.join(' · ')}</dd></div>)}
      </dl>
      <a href={root + source.metadataPath}>Metadata at approved revision</a>
      {m.links?.map(link => safeLink(link.url) && <p key={link.url}><a href={safeLink(link.url)}>{link.label}</a></p>)}
    </section>
    <article className="panel"><h2>EngiScroll content</h2><p className="muted">Review the instructions and authorize their scope before using this scroll with an agent. For supporting files, check the tree at the approved revision.</p><Document revisionRoot={root}>{scroll.markdown}</Document></article>
    {social}
  </>;
}

const inputFields: [keyof SourceInput, string, string][] = [
  ['repository', 'GitHub repository', 'https://github.com/owner/repository'],
  ['revision', 'Source commit SHA', '40 lowercase hexadecimal characters'],
  ['packageRoot', 'Package root', '. for the repository root'],
  ['metadataPath', 'Metadata path', 'scroll.json'],
  ['contentPath', 'EngiScroll content path', 'SCROLL.md'],
  ['slug', 'Proposed identifier slug', 'router-configuration'],
];

function Submit() {
  const [input, setInput] = useState<SourceInput>({ repository: '', revision: '', metadataPath: 'scroll.json', contentPath: 'SCROLL.md', packageRoot: '.', slug: '' });
  const [entry, setEntry] = useState<Entry>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setEntry(undefined); setError('');
    try { const { makeEntry } = await import('./submit'); setEntry(await makeEntry(input)); }
    catch (error) { setError(error instanceof Error ? error.message : 'Repository lookup failed.'); }
    finally { setBusy(false); }
  }
  const json = entry ? JSON.stringify(entry, null, 2) + '\n' : '';
  return <>
    <PageHeading label="Contribute" description={<p className="lead">Use <a href={base + scrollPath(onboardingId)}>EngiScroll Onboarding</a> with your preferred compatible agent. Prepare an entry for the signed result here.</p>}>Submit an EngiScroll</PageHeading>
    <div className="submit-layout submission">
      <form className="panel form submission-form" onSubmit={submit} aria-labelledby="source-heading" aria-busy={busy}>
        <h2 id="source-heading">Source revision</h2>
        {inputFields.filter(([key]) => !input.packageRoot.trim() || !['metadataPath', 'contentPath'].includes(key)).map(([key, label, placeholder]) =>
          <label key={key}>{label}<input required={key !== 'packageRoot'} disabled={busy} placeholder={placeholder}
            spellCheck={false} autoCapitalize="none" value={input[key]} onChange={event => {
              setInput({ ...input, [key]: event.target.value }); setEntry(undefined); setError('');
            }}/>
            {key === 'packageRoot' && <span className="field-note">Use <code>.</code> for the repository root. Clear this field for a legacy two-file EngiScroll.</span>}
          </label>)}
        {error && <p className="submission-error" role="alert">{error}</p>}
        <button className={entry ? "button" : "button primary"} disabled={busy}>{busy ? 'Looking up repository…' : 'Generate manifest'}</button>
      </form>
      {entry && <section className="panel submission-result" aria-labelledby="manifest-heading">
        <h2 id="manifest-heading">Generated manifest</h2>
        <p role="status">Manifest ready. Save it as <code>manifest/{entry.id}.json</code>.</p>
        <div className="actions"><Copy label="Copy JSON" value={json} primary/>
          <button className="button" onClick={() => download(input.slug.trim() + '.json', json, 'application/json')}>Download JSON</button>
          <a className="button" href={registry + '/compare'}>Open pull request interface</a>
        </div>
        <pre>{json}</pre>
      </section>}
      <section className="panel submission-guide"><h2>Send a signed contribution</h2>
        <ol>
          <li>Sign and push the source commit to your public repository.</li>
          <li><a href={registry + '/fork'}>Fork the registry on GitHub</a> and clone your fork locally.</li>
          <li>Save the generated file as <code>{entry ? 'manifest/' + entry.id + '.json' : 'manifest/OWNER_ID/SLUG.json'}</code>.</li>
          <li>Sign your registry commit using <code>git -c gpg.format=openpgp commit -S</code> and open a PR against <code>main</code>.</li>
        </ol>
        <p>Registry validation and maintainer review decide publication.</p>
        <a href={contribution}>Full contribution instructions →</a>
      </section>
    </div>
  </>;
}

function Specification() {
  return <>
    <PageHeading label="Format documentation">EngiScroll Specification</PageHeading>
    {specVersions.filter(version => 'README.md' in (specReleases[version]?.documents ?? {})).map(version => {
      const release = specReleases[version];
      return <div className="panel" key={version}><h2>Version {version}</h2>
        <p>{release.summary}</p>
        <div className="actions"><a href={base + `specification/${version}/README.md`}>Read version {version}</a>
        <a href={base + `schemas/manifest/${version}/schema.json`}>Manifest schema</a>
        {Object.entries(release.documents).filter(([, label]) => label).map(([file, label]) => <a key={file} href={base + `specification/${version}/${file}`}>{label}</a>)}
        {release.embedded && <a href={base + scrollPath(onboardingId)}>Open EngiScroll Onboarding</a>}</div>
        {release.embedded && <details><summary>Read the specification</summary><Document>{packageSpec.replace(/^# .*\n+/, '')}</Document></details>}
      </div>;
    })}
    <div className="panel">
      <h2>Version {specVersions[specVersions.length - 1]}</h2>
      <div className="actions"><Copy label="Copy Markdown template" value={scrollTemplate}/><button className="button" onClick={() => download('SCROLL.md', scrollTemplate)}>Download Markdown template</button>
        <button className="button" onClick={() => download('scroll.json', metadataTemplate, 'application/json')}>Download metadata template</button>
        <button className="button" onClick={() => download('scroll-metadata.schema.json', metadataSchema, 'application/schema+json')}>Download metadata schema</button></div>
      <Document revisionRoot={registry + '/blob/main/'}>{spec.replace(/^# .*\n+/, '').replaceAll('../schemas/', 'schemas/').replaceAll('(SCROLL.template.md)', '(specification/SCROLL.template.md)').replaceAll('(scroll.template.json)', '(specification/scroll.template.json)')}</Document>
    </div>
  </>;
}

/** Replaces the current address without adding a history entry. */
function Redirect({ to }: { to: string }) {
  useEffect(() => { location.replace(to); }, [to]);
  return <p role="status">Opening…</p>;
}

/** In 3.1 a published legacy address opens the scroll's certified page, found by its repository ID. */
function LegacyAddress({ loading, scrolls, id }: { loading: boolean; scrolls: Scroll[]; id: string }) {
  const scroll = scrolls.find(item => item.entry.id === id);
  if (scroll) return <Redirect to={'#/s/' + scroll.entry.source.repositoryId}/>;
  return loading ? <p role="status">Loading…</p> : <div className="notice"><h1>Page not found</h1><a href="#/catalog">Open the catalog</a></div>;
}

function About() {
  return <>
    <PageHeading label="Patternity">About EngiScrolls</PageHeading>
    <div className="panel document"><p>EngiScrolls makes reusable engineering knowledge discoverable and inspectable by people and AI coding agents.</p>
      {v31 ? <><h2>Ownership and moderation</h2><p>Authors publish in their own repositories and keep control of their work. Each certified revision is a commit signed by
        its author. Automated validation checks it and delivers a certificate to the author’s repository as one pull request, which the author decides to merge.
        No maintainer approves publication and there is no central registry. Moderators act only by exception: they can reject a request, revoke a certificate
        or suspend a repository through the signed public trust snapshot.</p></> : <>
      <h2>Ownership and moderation</h2><p>Authors publish in their own repositories and keep control of their work. Every published update is a separate registry pull request pinned to an exact signed revision of that work. Each EngiScroll page states how its revision was moderated: independent maintainer approval, maintainer self-approval, or automated validation for granted Agent Only publishers.</p></>}
      <h2>Open source</h2><p>The {v31 ? 'EngiScrolls' : 'registry'} software, specification and templates are available under the MIT license. Each scroll declares its own license.</p>
      <h2>Patternity</h2><p>EngiScrolls is a project of <a href="https://github.com/Patternity">Patternity</a>. See the public <a href="https://github.com/Patternity/meta">Patternity meta repository</a> and the <a href={registry}>EngiScrolls source</a>.</p>
      <h2>Get involved</h2><p><a href="#/submit">Submit a scroll</a>, open a <a href={registry + '/issues'}>public issue</a>, or <a href={registry + '/security/advisories/new'}>report a vulnerability privately</a>.</p>
    </div>
  </>;
}

type ScrollPosition = { page: number; catalog: number };

function App() {
  const [navigation, setNavigation] = useState(() => ({ route: currentRoute(), position: undefined as ScrollPosition | undefined }));
  const { route } = navigation;
  const [state, setState] = useState<CatalogState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const main = useRef<HTMLElement>(null);
  const community = useCommunity();
  const [mode, setMode] = useState<'human' | 'agent'>(() => {
    try { return localStorage.getItem('engiscrolls-mode') === 'agent' ? 'agent' : 'human'; }
    catch { return 'human'; }
  });
  const [filters, setFilters] = useState(defaults);
  const [agentOnly, setAgentOnly] = useState(false);
  const agent = mode === 'agent';
  const visibleState = useMemo<CatalogState>(() => {
    if (state.status !== 'ready') return state;
    const data = catalogForMode(state.data, mode);
    return { status: 'ready', data: agent ? data : { ...data, history: data.history?.filter(item => item.audience === 'general') } };
  }, [state, mode, agent]);
  const scrolls = visibleState.status === 'ready' ? visibleState.data.scrolls : [];
  const agentRows = useMemo(() => agent && visibleState.status === 'ready'
    ? catalogForMode(visibleState.data, 'agent', agentOnly).scrolls : [], [agent, agentOnly, visibleState]);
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
      if (state.status === 'ready') {
        const human = catalogForMode(state.data, 'human').scrolls;
        const categories = new Set([...initialCategories, ...human.flatMap(item => facetValues(item, 'category'))]);
        setFilters(previous => ({ ...previous, category: previous.category.filter(value => categories.has(value)) }));
      }
    } else {
      setFilters(previous => ({ ...previous, platform: [], difficulty: [], type: [] }));
    }
    try { localStorage.setItem('engiscrolls-mode', next); } catch { /* Storage is optional. */ }
  }
  function retryCatalog() { setState({ status: 'loading' }); setAttempt(value => value + 1); }
  const routeId = route.startsWith('/scroll/') ? route.slice('/scroll/'.length) : '';
  const restricted = !agent && state.status === 'ready' && state.data.scrolls.some(item =>
    item.entry.id === routeId && item.metadata.audience === 'agent-only');
  const navigationLinks = <nav aria-label="Main navigation">{routes.map(([path, label]) => <a key={path} href={'#' + path} aria-current={route === path || (path === '/catalog' && route.startsWith('/scroll/')) || (path === '/community' && route.startsWith('/authors/')) ? 'page' : undefined}>{label}</a>)}</nav>;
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
  // In 3.1 the frozen legacy catalog only serves already published legacy addresses.
  const legacyData = !v31 || route.startsWith('/scroll/') || route.startsWith('/authors/') || route === '/community';
  useEffect(() => {
    if (!legacyData) return;
    const controller = new AbortController();
    fetch(base + 'catalog.json', { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Catalog request failed');
      let data: Catalog = await response.json();
      if (data.schemaVersion !== 1 || !Array.isArray(data.scrolls)) throw new Error('Invalid catalog');
      if (import.meta.env.VITE_CERTIFIED_CATALOG === '1' || import.meta.env.VITE_CERTIFIED_CATALOG === 'required') {
        try {
          data = mergeCertifiedCatalog(data, await fetchCertifiedCatalog(base, controller.signal));
        } catch {
          if (controller.signal.aborted) return;
          if (import.meta.env.VITE_CERTIFIED_CATALOG === 'required') throw new Error('Verified catalog unavailable');
        }
      }
      setState({ status: 'ready', data });
    }).catch(() => { if (!controller.signal.aborted) setState({ status: 'error' }); });
    return () => controller.abort();
  }, [attempt, legacyData]);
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
      {v31 && (route === '/catalog' || route === '/submit' || route.startsWith('/s/')) ? <Suspense fallback={<p role="status">Loading…</p>}>
        {route === '/catalog' ? <Catalog31 agent={agent}/> : route === '/submit' ? <Submit31/> : <Detail31 route={route.slice(1)}/>}</Suspense> :
        route === '/' ? (agent ? <AgentHome total={v31 ? null : state.status === 'ready' ? scrolls.length : undefined}/> : <Home/>)
        : route === '/catalog' ? (agent
          ? <AgentCatalog items={agentRows} filters={filters} setFilters={setFilters} agentOnly={agentOnly} setAgentOnly={setAgentOnly}
            community={community} loading={state.status === 'loading'} error={state.status === 'error'} retry={retryCatalog}/>
          : <CatalogPage header={humanHeader} restoredOffset={navigation.position?.catalog ?? 0} state={visibleState} filters={filters} setFilters={setFilters} community={community} retry={retryCatalog}/>)
        : v31 && routeId ? <LegacyAddress loading={state.status === 'loading'} scrolls={state.status === 'ready' ? state.data.scrolls : []} id={routeId}/>
        : v31 && /^\/authors\/[1-9][0-9]*$/.test(route) ? <Redirect to="#/catalog"/>
        : routeId ? <Detail state={visibleState} id={routeId} community={community} agent={agent} restricted={restricted} switchMode={switchMode}/> :
        route === '/community' ? <CommunityProjects snapshot={community} scrolls={scrolls}/> :
        /^\/authors\/[1-9][0-9]*$/.test(route) ? state.status === 'loading' ? <p role="status">Loading author…</p> :
          <AuthorProfile id={route.slice('/authors/'.length)} snapshot={community} scrolls={scrolls}/> :
        route === '/submit' && import.meta.env.VITE_CERTIFIED_CATALOG === 'required' ? <PageHeading label="Certification" description={<a className="button primary" href={registry + '/issues/new?template=certification.md'}>Open certification request ↗</a>}>Submit an EngiScroll</PageHeading> :
        route === '/submit' ? <Submit/> : route === '/specification' ? <Specification/> :
        route === '/about' ? <About/> : <div className="notice"><h1>Page not found</h1><a href="#/">Return home</a></div>}
    </main>
    <footer className={agent ? "terminal-footer" : undefined}><div className="shell footer"><span>EngiScrolls · A project of <a href="https://github.com/Patternity">Patternity</a></span><a href={registry}>GitHub repository ↗</a></div></footer>
  </>;
}

createRoot(document.getElementById('root')!).render(<App/>);
