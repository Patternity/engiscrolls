import { useEffect, useRef, useState, type FormEvent } from 'react';
import Markdown from 'react-markdown';
import { safeLink } from '../catalog';
import { formatLocator, parseLocator } from './core';
import {
  certifiedReadme, copyForAgent, loadTrust, resolveLocator, resolveSubmission, searchPage, site31, SiteFailure, verifyAll,
  type Card, type Submission,
} from './site';

const failureText = (error: unknown) => {
  if (error instanceof SiteFailure) {
    if (error.kind === 'rate-limited') return `GitHub's rate limit was reached${error.retryAt ? `; retry after ${new Date(error.retryAt).toLocaleTimeString()}` : ''}. Results already shown stay valid.`;
    if (error.kind === 'offline') return 'You are offline. Previously verified pages remain available.';
    if (error.kind === 'not-found') return 'Not found on GitHub.';
    if (error.kind === 'unavailable') return 'GitHub is temporarily unavailable. Try again.';
    return error.message;
  }
  return error instanceof Error ? error.message : 'Request failed';
};

function Copy({ label, produce }: { label: string; produce: () => Promise<string> | string }) {
  const [status, setStatus] = useState('');
  return <span className="copy"><button className="button" onClick={async () => {
    setStatus('');
    try { await navigator.clipboard.writeText(await produce()); setStatus('Copied'); } catch (error) { setStatus(failureText(error)); }
  }}>{label}</button><span role="status">{status}</span></span>;
}

const limitsNote = 'Automated Validation checked the signed source, files, schemas, limits and policy. No person reviewed it; it does not establish correctness, safety or authorship.';

function CardView({ card }: { card: Card }) {
  const { payload, card: meta } = card.verified;
  return <article className="result" data-repository={card.repositoryId}>
    <div className="catalog-card-heading"><div>
      <p className="eyebrow">{meta.type || 'EngiScroll'} · v{payload.release}{payload.audience === 'agent-only' ? ' · Agent Only' : ''}</p>
      <h2><a href={'#/' + formatLocator(card.repositoryId, card.packageRoot)}>{meta.title}</a></h2>
    </div><Copy label="Copy for Agent" produce={() => copyForAgent(card)}/></div>
    <p>{meta.summary}</p>
    <p className="muted catalog-author"><a href={`https://github.com/${card.fullName}`}>{card.fullName}</a> · ☆ {card.stars.toLocaleString('en')} repository {card.stars === 1 ? 'star' : 'stars'}</p>
    <div className="tags">{meta.categories.map(tag => <span className="category" key={tag}>{tag}</span>)}{meta.tags.map(tag => <span key={tag}>{tag}</span>)}</div>
    <p className="muted catalog-status">Certificate verified · Automated Validation{payload.warnings.length ? ` · screening notes: ${payload.warnings.join(', ')}` : ''}</p>
  </article>;
}

/** Catalog of EngiScrolls 3.1: one GitHub Search page at a time, verified in the browser. */
export function Catalog31({ agent }: { agent: boolean }) {
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [agentOnly, setAgentOnly] = useState(false);
  const [cards, setCards] = useState<Card[]>([]);
  const [isolated, setIsolated] = useState(0);
  const [page, setPage] = useState(1);
  const [state, setState] = useState<{ status: 'idle' | 'loading' | 'done' | 'error'; message?: string; more?: boolean; total?: number }>({ status: 'idle' });
  const controller = useRef<AbortController | undefined>(undefined);
  async function load(term: string, pageNumber: number) {
    controller.current?.abort();
    const current = controller.current = new AbortController();
    setState(previous => ({ ...previous, status: 'loading' }));
    try {
      const [trust, result] = await Promise.all([loadTrust(current.signal), searchPage(term, pageNumber, current.signal)]);
      const verified = await verifyAll(result.items, trust, current.signal);
      if (current.signal.aborted) return;
      const found = verified.filter((item): item is Card => 'verified' in item);
      setCards(previous => pageNumber === 1 ? found : [...previous, ...found.filter(card => !previous.some(other => other.repositoryId === card.repositoryId))]);
      setIsolated(previous => (pageNumber === 1 ? 0 : previous) + verified.length - found.length);
      setState({ status: 'done', more: pageNumber * site31.pageSize < Math.min(result.total_count, 1000), total: result.total_count,
        message: result.incomplete_results ? 'GitHub returned incomplete results; some repositories may be missing.' : undefined });
    } catch (error) {
      if (!current.signal.aborted) setState({ status: 'error', message: failureText(error) });
    }
  }
  useEffect(() => { void load(submitted, page); return () => controller.current?.abort(); }, [submitted, page]);
  const visible = cards.filter(card => agent ? !agentOnly || card.verified.payload.audience === 'agent-only' : card.verified.payload.audience === 'general');
  return <>
    <section className="catalog-intro engineering-grid"><div className="catalog-title">
      <div className="page-heading"><p className="eyebrow">Discovery</p><h1>EngiScroll catalog</h1></div>
      <p>Repositories with the <code>engiscroll</code> topic, verified in your browser.</p></div>
      <form className="catalog-search" role="search" onSubmit={(event: FormEvent) => { event.preventDefault(); setPage(1); setSubmitted(query); }}>
        <label>Search catalog<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Repository name or keyword"/></label>
        <button className="button">Search</button>
      </form>
    </section>
    {agent && <label><input type="checkbox" checked={agentOnly} onChange={event => setAgentOnly(event.target.checked)}/> Agent Only</label>}
    <section className="catalog-content" aria-label="Catalog results" tabIndex={0}>
      <p className="muted" role="status">{state.status === 'loading' ? 'Searching GitHub…' : `${visible.length} verified ${visible.length === 1 ? 'EngiScroll' : 'EngiScrolls'}` +
        (state.total !== undefined ? ` among ${Math.min(state.total, 1000)} GitHub candidates checked so far` : '') + (isolated ? `; ${isolated} candidates without a valid certificate were skipped` : '')}.
        Sorted by GitHub repository stars. Filters apply to verified results only.</p>
      {state.message && <p className="notice" role="alert">{state.message} {state.status === 'error' && <button className="button" onClick={() => void load(submitted, page)}>Try again</button>}</p>}
      <div className="results catalog-results">{visible.map(card => <CardView key={card.repositoryId + card.packageRoot} card={card}/>)}</div>
      {state.status === 'done' && state.more && <button className="button catalog-more" onClick={() => setPage(value => value + 1)}>Load more from GitHub</button>}
      {state.status === 'done' && !visible.length && !state.more && <p className="notice">No verified EngiScrolls match. GitHub indexes new topics with a delay.</p>}
      <p className="muted">{limitsNote}</p>
    </section>
  </>;
}

/** Direct page for one scroll; works without search. */
export function Detail31({ route }: { route: string }) {
  const locator = parseLocator(route);
  const [card, setCard] = useState<Card>();
  const [readme, setReadme] = useState<string>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!locator) return;
    const controller = new AbortController();
    resolveLocator(locator, controller.signal).then(found => {
      setCard(found);
      return certifiedReadme(found, controller.signal).then(setReadme, () => setReadme(''));
    }).catch(problem => { if (!controller.signal.aborted) setError(failureText(problem)); });
    return () => controller.abort();
  }, [route]);
  if (!locator) return <div className="notice"><h1>Invalid EngiScroll link</h1></div>;
  if (error) return <div className="notice" role="alert"><h1>EngiScroll unavailable</h1><p>{error}</p></div>;
  if (!card) return <p role="status">Verifying certificate…</p>;
  const { payload, card: meta } = card.verified;
  if (card.verified.restrictions.length) return <div className="notice" role="alert"><h1>{meta.title}</h1><p>This EngiScroll is restricted: {card.verified.restrictions.map(item => item.kind).join(', ')}.</p></div>;
  const source = `https://github.com/${card.fullName}/tree/${payload.revision}${payload.packageRoot === '.' ? '' : '/' + payload.packageRoot}`;
  return <>
    <header className="page-heading engineering-grid"><div className="page-back"><a href="#/catalog">← Back to catalog</a></div>
      <p className="eyebrow">{meta.type || 'EngiScroll'} · v{payload.release} · {payload.audience}</p><h1>{meta.title}</h1>
      <div className="page-description"><p className="lead">{meta.summary}</p></div></header>
    <div className="actions"><Copy label="Copy for Agent" produce={() => copyForAgent(card)}/>
      <Copy label="Copy Link" produce={() => new URL('#/' + formatLocator(card.repositoryId, card.packageRoot), document.baseURI).href}/>
      <a className="button" href={source}>View certified source</a></div>
    <section className="panel"><h2>Certificate</h2><dl>
      <dt>Repository</dt><dd>{card.fullName} (ID {payload.repositoryId}, owner ID {payload.ownerId})</dd>
      <dt>Certified revision</dt><dd><code>{payload.revision}</code></dd>
      <dt>Inventory SHA-256</dt><dd><code>{payload.inventorySha256}</code></dd>
      <dt>Level</dt><dd>Automated Validation · policy {payload.policy} · issued {payload.issuedAt.slice(0, 10)}</dd>
      {payload.warnings.length > 0 && <><dt>Screening notes</dt><dd>{payload.warnings.join(', ')}</dd></>}
    </dl><p className="muted">{limitsNote}</p></section>
    <article className="panel"><h2>README</h2>{readme === undefined ? <p role="status">Loading README…</p> : readme === ''
      ? <p>README unavailable; the certificate details above remain valid.</p>
      : <div className="document"><Markdown skipHtml urlTransform={url => safeLink(url, `https://github.com/${card.fullName}/blob/${payload.revision}/`)}
        components={{ img: ({ alt }) => <span>{alt}</span> }}>{readme}</Markdown></div>}</article>
  </>;
}

/** Request Certification: resolves the exact commit, then hands the public command to GitHub. */
export function Submit31() {
  const [url, setUrl] = useState('');
  const [root, setRoot] = useState('.');
  const [result, setResult] = useState<Submission>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(''); setResult(undefined);
    try { setResult(await resolveSubmission(url, root.trim() || '.')); } catch (problem) { setError(failureText(problem)); } finally { setBusy(false); }
  }
  return <>
    <header className="page-heading engineering-grid"><p className="eyebrow">Certification</p><h1>Submit an EngiScroll</h1>
      <div className="page-description"><p className="lead">Request automated certification of a signed commit in your public repository. No account here, no token, no fork.</p></div></header>
    <div className="submit-layout submission">
      <form className="panel form submission-form" onSubmit={submit} aria-busy={busy}>
        <h2>Source repository</h2>
        <label>GitHub repository or commit URL<input required value={url} disabled={busy} onChange={event => setUrl(event.target.value)} placeholder="https://github.com/owner/repository" spellCheck={false}/></label>
        <label>Package root<input value={root} disabled={busy} onChange={event => setRoot(event.target.value)} spellCheck={false}/>
          <span className="field-note">Use <code>.</code> when scroll.json is at the repository root.</span></label>
        {error && <p className="submission-error" role="alert">{error}</p>}
        <button className="button primary" disabled={busy}>{busy ? 'Checking repository…' : 'Check repository'}</button>
      </form>
      {result && <section className="panel submission-result" aria-labelledby="request-heading">
        <h2 id="request-heading">Request Certification</h2>
        <dl><dt>Repository</dt><dd>{result.fullName} (ID {result.repositoryId}, owner ID {result.ownerId})</dd>
          <dt>Commit to certify</dt><dd><code>{result.revision}</code> (tip of {result.defaultBranch})</dd>
          <dt>EngiScroll</dt><dd>{result.scroll ? `${result.scroll.id} ${result.scroll.version} · ${result.scroll.audience}` : 'scroll.json not found at this path'}</dd></dl>
        {result.unsignedHint && <p className="notice" role="alert">{result.unsignedHint}</p>}
        {!result.hasTopic && <p className="notice">Add the <code>engiscroll</code> topic to the repository so the catalog can find it after merge. Certification does not require it.</p>}
        <ol>
          <li>Install the <a href={site31.appInstallUrl}>EngiScrolls Certification GitHub App</a> for this repository only, if it is not installed yet. It needs Metadata read, Contents write and Pull requests write to open one pull request with the certificate; it cannot merge.</li>
          <li><Copy label="Copy command" produce={() => result.command}/> then post it as a new comment in the <a href={site31.intakeIssueUrl}>certification intake Issue</a> from your GitHub account. The comment is public and is deleted after processing.</li>
          <li>Check <a href={result.prSearchUrl}>pull requests in your repository</a>. A valid request opens one pull request with <code>ENGISCROLL.cert.json</code>. Merging follows your repository's rules.</li>
        </ol>
        <pre>{result.command}</pre>
        <p className="muted">Local agent equivalent, after you approve posting publicly: <code>{result.ghCommand}</code></p>
        <p className="muted">{limitsNote}</p>
      </section>}
    </div>
  </>;
}
