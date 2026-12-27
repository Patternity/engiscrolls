import { useState, type FormEvent } from 'react';
import { resolveSubmission, site31, SiteFailure, type Submission } from './site';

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

const limitsNote = 'Automated Validation checked the source revision, files, schemas, limits and policy. No person reviewed it; it does not establish correctness, safety or authorship.';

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
      <div className="page-description"><p className="lead">Request automated certification of an exact commit on the default branch of your public repository. No account here, no token, no fork.</p></div></header>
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
        {result.certifiedHint && <p className="notice" role="alert">{result.certifiedHint}</p>}
        {!result.hasTopic && <p className="notice">Add the <code>engiscroll</code> topic to the repository so the catalog can find it after merge. Certification does not require it.</p>}
        <ol>
          <li>Install the <a href={site31.appInstallUrl}>EngiScrolls Certification GitHub App</a> for this repository only, if it is not installed yet. It needs Metadata read, Contents write and Pull requests write to open one pull request with the certificate; it cannot merge.</li>
          <li><Copy label="Copy command" produce={() => result.command}/> then post it as a new comment in the <a href={site31.intakeIssueUrl}>certification intake Issue</a> from your GitHub account, as the owner or an administrator of the repository. The comment authorizes this exact commit; it is public and is deleted after processing. A commit signature is optional: when the commit is signed with the OpenPGP key registered on your account, the certificate records it.</li>
          <li>Check <a href={result.prSearchUrl}>pull requests in your repository</a>. A valid request opens one pull request with <code>ENGISCROLL.cert.json</code>. Merging follows your repository's rules.</li>
        </ol>
        <pre>{result.command}</pre>
        <p className="muted">Local agent equivalent, after you approve posting publicly: <code>{result.ghCommand}</code></p>
        <p className="muted">{limitsNote}</p>
      </section>}
    </div>
  </>;
}
