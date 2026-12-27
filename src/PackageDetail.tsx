import { useEffect, useState } from 'react';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { createLowlight } from 'lowlight';
import { toJsxRuntime } from 'hast-util-to-jsx-runtime';
import bash from 'highlight.js/lib/languages/bash';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import yaml from 'highlight.js/lib/languages/yaml';
import { cardPath, download, safeLink } from './catalog';
import { localReference } from './package-model';
import { specReleases } from './spec-version';
import { certifiedObjectUrl, certifiedText, copyForAgent, sourceLinks, type Card } from './v31/site';
import { failureText } from './useCatalog';
import { SiteFailure } from './v31/site';

export const markdownCapabilities = Object.fromEntries(Object.entries(specReleases).map(([version, release]) => [version, release.markdown]));

const highlight = createLowlight({ bash, sh: bash, json, javascript, js: javascript, typescript, ts: typescript, python, py: python, yaml });
type OpenDocument = 'readme' | 'method' | 'skill' | 'manifest' | 'requirements' | 'inventory';
const documents: Record<OpenDocument, string> = { readme: 'README', method: 'Methodology', skill: 'Agent Skill',
  manifest: 'Manifest', requirements: 'Requirements', inventory: 'Files and checksums' };
const files: Partial<Record<OpenDocument, string>> = { readme: 'README.md', method: 'SCROLL.md', skill: 'SKILL.md', requirements: 'requirements.json' };

/** Reads one certified document on demand; every byte is checked against the signed inventory first. */
function useCertifiedDocument(card: Card, path: string | undefined) {
  const [state, setState] = useState<{ path?: string; text?: string; error?: string }>({});
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    setState({ path });
    certifiedText(card, path, controller.signal).then(text => setState({ path, text }), error => {
      if (!controller.signal.aborted) setState({ path, error: error instanceof SiteFailure && error.kind !== 'invalid' ? failureText(error) : `${path} did not match the certificate and is not shown.` });
    });
    return () => controller.abort();
  }, [card, path]);
  return state.path === path ? state : {};
}

/** Package images are shown only as verified object URLs of revision A. */
function CertifiedImage({ card, path, alt }: { card: Card; path: string; alt: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    let created: string | undefined;
    certifiedObjectUrl(card, path, controller.signal).then(value => { created = value; setUrl(value); }, () => undefined);
    return () => { controller.abort(); if (created) URL.revokeObjectURL(created); };
  }, [card, path]);
  return url ? <img className="package-image" src={url} alt={alt}/> : <span>{alt}</span>;
}

export default function PackageDetail({ card, agent = false }: { card: Card; agent?: boolean }) {
  const [activeDocument, setDocument] = useState<OpenDocument>('readme');
  const [status, setStatus] = useState('');
  const manifest = card.verified.manifest as Record<string, unknown> & { cover?: string; schemaVersion?: string; evidence?: { path: string; level: string }[] };
  const capabilities = markdownCapabilities[card.verified.payload.manifestVersion];
  const links = sourceLinks(card);
  const path = activeDocument === 'manifest' || activeDocument === 'inventory' ? undefined : files[activeDocument];
  const loaded = useCertifiedDocument(card, activeDocument === 'requirements' && card.requirements ? undefined : path);
  const rendered = activeDocument === 'readme' || activeDocument === 'method' || activeDocument === 'skill';
  const inventory = card.verified.inventory;
  const cover = typeof manifest.cover === 'string' && inventory.some(item => item.path === manifest.cover) ? manifest.cover : undefined;
  if (!capabilities) return <p role="alert">This package version is unsupported.</p>;

  async function copyPrompt() {
    try {
      const text = await copyForAgent(card);
      await navigator.clipboard.writeText(text);
      setStatus('Copied');
    } catch (error) {
      setStatus(error instanceof SiteFailure ? (error.kind === 'invalid' ? error.message : failureText(error)) : 'Clipboard unavailable. Copy the page address.');
    }
  }
  async function copyLink() {
    try { await navigator.clipboard.writeText(new URL(cardPath(card), document.baseURI).href); setStatus('Copied'); }
    catch { setStatus('Clipboard unavailable. Copy the page address.'); }
  }

  return <>
    <div className="actions scroll-actions" role="group" aria-label="EngiScroll actions">
      <div className="scroll-primary">
        <button className="button primary" aria-describedby="copy-for-agent-help" onClick={copyPrompt}>Copy for Agent</button>
        <span className="muted" id="copy-for-agent-help">Paste into your AI agent and describe your task.</span>
      </div>
      <button className="button" onClick={copyLink}>Copy Link</button>
      <a className="button" href={links.archive}>Download Source</a>
      <a className="button" href={links.tree}>View Source</a>
      {status && <span className="copy-feedback" role="status">{status}</span>}
    </div>
    <div className={agent ? undefined : "publication-layout"}>
    <div className="publication-reader">
    <div className="package-nav" role="group" aria-label="Package documents">
      {(Object.keys(documents) as OpenDocument[]).map(key =>
        <button key={key} className="button" aria-pressed={activeDocument === key} onClick={() => setDocument(key)}>{documents[key]}</button>)}
    </div>
    <article className="panel package-document" aria-label={documents[activeDocument]}>
      {loaded.error && <p role="alert">{loaded.error}</p>}
      {rendered && !loaded.text && !loaded.error && <p role="status">Loading {path}…</p>}
      {!agent && activeDocument === 'readme' && cover && loaded.text && !loaded.text.includes(cover) && <CertifiedImage card={card} path={cover} alt=""/>}
      {activeDocument === 'skill' && loaded.text && <button className="button" onClick={() => download('SKILL.md', loaded.text!)}>Download SKILL.md</button>}
      {rendered && loaded.text && <div className="document"><Markdown skipHtml remarkPlugins={capabilities.tables ? [remarkGfm] : []}
        urlTransform={url => url}
        components={{
          h1: ({ children }) => <h2>{children}</h2>,
          a: ({ href, children }) => {
            const file = href && localReference(href, path!);
            const allowed = href?.startsWith('#') ? undefined : file && inventory.some(item => item.path === file) ?
              links.blob(file) + (href?.includes('#') ? '#' + href.split('#')[1] : '') : href && safeLink(href);
            return allowed ? <a href={allowed} rel="noreferrer">{children}</a> : <span>{children}</span>;
          },
          img: ({ src, alt }) => {
            const file = typeof src === 'string' ? localReference(src, path!) : undefined;
            return !agent && capabilities.localImages && file && inventory.some(item => item.path === file)
              ? <CertifiedImage card={card} path={file} alt={alt ?? ''}/> : <span>{alt}</span>;
          },
          code: ({ className, children }) => {
            const language = /^language-([a-z0-9-]+)$/i.exec(className ?? '')?.[1];
            if (!capabilities.syntaxHighlighting || !language || !highlight.registered(language)) return <code>{children}</code>;
            const tree = highlight.highlight(language, String(children));
            return <code className={className}>{toJsxRuntime(tree, { Fragment, jsx, jsxs })}</code>;
          },
        }}>{activeDocument === 'skill' ? loaded.text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '') : loaded.text}</Markdown></div>}
      {activeDocument === 'manifest' && <><h2>Manifest</h2><pre>{JSON.stringify(manifest, null, 2)}</pre></>}
      {activeDocument === 'requirements' && (card.requirements || loaded.text) &&
        <><h2>Requirements</h2><pre>{card.requirements ? JSON.stringify(card.requirements, null, 2) : loaded.text}</pre></>}
      {activeDocument === 'inventory' && <>
        <h2>Certified inventory</h2><p>Inventory SHA-256 <code>{card.verified.payload.inventorySha256}</code></p>
        <ul className="inventory">{inventory.map(file => <li key={file.path}>
          <a href={links.blob(file.path)}>{file.path}</a> · {file.size} bytes<br/><code>{file.sha256}</code>
        </li>)}</ul>
      </>}
    </article>
    </div>
    <CertificatePanel card={card}/>
    </div>
  </>;
}

/** What the certificate states, and what it does not. */
export function CertificatePanel({ card }: { card: Card }) {
  const { payload } = card.verified;
  const links = sourceLinks(card);
  const manifest = card.verified.manifest as { evidence?: { path: string; level: string }[] };
  return <section className="panel publication-evidence" aria-labelledby="publication-evidence"><h2 id="publication-evidence">Certificate</h2><dl>
    <dt>Certified revision</dt><dd><a href={links.commit}><code>{payload.revision}</code></a></dd>
    <dt>Source authorization</dt><dd>{payload.signerId ? 'Revision signed by the requester (OpenPGP key registered on GitHub)' : 'Exact revision named in an authorized request (no author signature)'}</dd>
    <dt>Level</dt><dd>Automated Validation · policy {payload.policy}</dd>
    <dt>Issued</dt><dd><time dateTime={payload.issuedAt}>{payload.issuedAt.slice(0, 10)}</time> by {payload.issuer}</dd>
    <dt>Specification</dt><dd>{payload.manifestVersion} · Package validation passed</dd>
    <dt>Audience</dt><dd>{payload.audience === 'agent-only' ? 'Agent Only' : 'General'} · {payload.authorship} authorship</dd>
    <dt>Screening notes</dt><dd>{payload.warnings.length ? payload.warnings.join('; ') : 'None'}</dd>
    <dt>License</dt><dd>{card.verified.card.license}</dd>
    <dt>Inventory SHA-256</dt><dd><code>{payload.inventorySha256}</code></dd>
    {manifest.evidence?.map(item => <div key={item.path} className="definition"><dt>Author evidence</dt>
      <dd><a href={links.blob(item.path)}>{item.level}</a></dd></div>)}
  </dl>
  <p className="muted">Automated Validation checked the source revision, files, schemas, limits and policy. No person reviewed it; it does not establish correctness, safety or authorship.</p>
  </section>;
}
