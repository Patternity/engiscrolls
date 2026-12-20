import { useState } from 'react';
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
import { download, safeLink, scrollPath } from './catalog';
import { localReference } from './package-model';
import type { Scroll } from './model';
import { agentPrompt } from './resolution';

export const markdownCapabilities = {
  '1.0.0': { tables: false, syntaxHighlighting: false, localImages: false },
  '2.0.0': { tables: true, syntaxHighlighting: true, localImages: true },
  '2.1.0': { tables: true, syntaxHighlighting: true, localImages: true },
} as const;

const highlight = createLowlight({ bash, sh: bash, json, javascript, js: javascript, typescript, ts: typescript,
  python, py: python, yaml });
type OpenDocument = 'readme' | 'method' | 'skill' | 'manifest' | 'requirements' | 'inventory';

export default function PackageDetail({ scroll, agent = false }: { scroll: Scroll; agent?: boolean }) {
  const pkg = scroll.package!;
  const source = scroll.entry.source;
  const [activeDocument, setDocument] = useState<OpenDocument>('readme');
  const [status, setStatus] = useState('');
  const capabilities = markdownCapabilities[pkg.manifest.schemaVersion];
  if (!capabilities || scroll.entry.schemaVersion !== 2) return <p role="alert">This package version is unsupported.</p>;
  const base = import.meta.env.BASE_URL;
  const archive = base + pkg.archive;
  const root = source.repository + '/blob/' + source.revision + '/' +
    (scroll.entry.source.packageRoot === '.' ? '' : scroll.entry.source.packageRoot + '/');
  const revision = source.repository + '/commit/' + source.revision;
  const cover = pkg.manifest.cover && pkg.images[pkg.manifest.cover];
  const documents: Record<OpenDocument, string> = { readme: 'README', method: 'Methodology', skill: 'Agent Skill',
    manifest: 'Manifest', requirements: 'Requirements', inventory: 'Files and checksums' };
  const path = activeDocument === 'skill' ? 'SKILL.md' : activeDocument === 'method' ? 'SCROLL.md' : 'README.md';
  const display = activeDocument === 'skill' ? pkg.skill : activeDocument === 'method' ? scroll.markdown : pkg.readme;
  const rendered = ['readme', 'method', 'skill'].includes(activeDocument);

  const publicLink = new URL(scrollPath(scroll.entry.id), document.baseURI).href;

  async function copyPrompt() {
    const prompt = agentPrompt(scroll, document.baseURI);
    try { await navigator.clipboard.writeText(prompt); setStatus('Copied'); }
    catch { setStatus('Clipboard unavailable. Use the package and checksum links.'); }
  }

  async function copyLink() {
    try { await navigator.clipboard.writeText(publicLink); setStatus('Copied'); }
    catch { setStatus('Clipboard unavailable. Copy the page address.'); }
  }

  return <>
    <div className="actions scroll-actions" role="group" aria-label="EngiScroll actions">
      <div className="scroll-primary">
        <button className="button primary" aria-describedby="copy-for-agent-help" onClick={copyPrompt}>Copy for Agent</button>
        <span className="muted" id="copy-for-agent-help">Paste into your AI agent and describe your task.</span>
      </div>
      <button className="button" onClick={copyLink}>Copy Link</button>
      <a className="button" href={archive} download={pkg.manifest.id + '.zip'}>Download Package</a>
      <a className="button" href={revision}>View Source</a>
      {status && <span className="copy-feedback" role="status">{status}</span>}
    </div>
    <div className={agent ? undefined : "publication-layout"}>
    <div className="publication-reader">
    <div className="package-nav" role="group" aria-label="Package documents">
      {(Object.keys(documents) as OpenDocument[]).map(key =>
        <button key={key} className="button" aria-pressed={activeDocument === key} onClick={() => setDocument(key)}>{documents[key]}</button>)}
    </div>
    <article className="panel package-document" aria-label={documents[activeDocument]}>
      {!agent && activeDocument === 'readme' && cover && !pkg.readme.includes(pkg.manifest.cover!) && <img className="package-image" src={base + cover} alt="" />}
      {activeDocument === 'skill' && <button className="button" onClick={() => download('SKILL.md', pkg.skill)}>Download SKILL.md</button>}
      {rendered && <div className="document"><Markdown skipHtml remarkPlugins={capabilities.tables ? [remarkGfm] : []}
        urlTransform={url => url}
        components={{
          h1: ({ children }) => <h2>{children}</h2>,
          a: ({ href, children }) => {
            const file = href && localReference(href, path);
            const allowed = href?.startsWith('#') ? undefined : file && pkg.inventory.some(item => item.path === file) ?
              root + file + (href?.includes('#') ? '#' + href.split('#')[1] : '') : href && safeLink(href);
            return allowed ? <a href={allowed} rel="noreferrer">{children}</a> : <span>{children}</span>;
          },
          img: ({ src, alt }) => {
            const file = src && localReference(src, path);
            const image = file && Object.hasOwn(pkg.images, file) && pkg.images[file];
            return !agent && capabilities.localImages && image ? <img className="package-image" src={base + image} alt={alt ?? ''}/> : <span>{alt}</span>;
          },
          code: ({ className, children }) => {
            const language = /^language-([a-z0-9-]+)$/i.exec(className ?? '')?.[1];
            if (!capabilities.syntaxHighlighting || !language || !highlight.registered(language)) return <code>{children}</code>;
            const tree = highlight.highlight(language, String(children));
            return <code className={className}>{toJsxRuntime(tree, { Fragment, jsx, jsxs })}</code>;
          },
        }}>{activeDocument === 'skill' ? display.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '') : display}</Markdown></div>}
      {activeDocument === 'manifest' && <><h2>Manifest</h2><pre>{JSON.stringify(pkg.manifest, null, 2)}</pre></>}
      {activeDocument === 'requirements' && <><h2>Requirements</h2><pre>{JSON.stringify(pkg.requirements, null, 2)}</pre></>}
      {activeDocument === 'inventory' && <>
        <h2>Approved inventory</h2><p>Archive SHA-256 <code>{pkg.sha256}</code></p>
        <div className="actions"><a href={new URL('SHA256SUMS', new URL(archive, document.baseURI)).href}>Archive checksum</a>
          <a href={new URL('inventory.json', new URL(archive, document.baseURI)).href}>Inventory JSON</a></div>
        <ul className="inventory">{pkg.inventory.map(file => <li key={file.path}>
          <a href={root + file.path}>{file.path}</a> · {file.size} bytes<br/><code>{file.sha256}</code>
        </li>)}</ul>
      </>}
    </article>
    </div>
    <section className="panel publication-evidence" aria-labelledby="publication-evidence"><h2 id="publication-evidence">Publication evidence</h2><dl>
      <dt>Approved commit</dt><dd><a href={revision}><code>{source.revision}</code></a></dd>
      <dt>Specification</dt><dd>{pkg.manifest.schemaVersion} · Package validation passed</dd>
      <dt>Provenance</dt><dd>OpenPGP key <code>{scroll.signer}</code></dd>
      <dt>Moderation</dt><dd>{scroll.approval ?
        <a href={scroll.approval}>{scroll.approvalType === 'agent-policy' ? 'Automated Validation' : scroll.approvalType === 'maintainer-self' ? 'Maintainer self-approval' : 'Independent maintainer approval'}</a> : 'Local validation only'}</dd>
      <dt>Static security screening</dt><dd>Performed during validation. Inspect instructions before use.</dd>
      <dt>AI-assisted review</dt><dd>Not performed</dd>
      <dt>License</dt><dd><a href={root + 'LICENSE'}>{pkg.manifest.license}</a></dd>
      {pkg.manifest.evidence?.map(item => <div key={item.path} className="definition"><dt>Author evidence</dt>
        <dd><a href={root + item.path}>{item.level}</a></dd></div>)}
    </dl></section>
    </div>
  </>;
}
