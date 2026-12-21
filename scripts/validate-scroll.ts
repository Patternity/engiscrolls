import Ajv from 'ajv';
import schema from '../schemas/scroll-metadata.schema.json';
import type { Metadata } from '../src/model';
import { check } from './github';

const validate = new Ajv().compile<Metadata>(schema);
export const metadataLimit = 32_768;
export const markdownLimit = 131_072;

export function parseScroll(raw: string, markdown: string, slug: string) {
  check(Buffer.byteLength(raw) <= metadataLimit && Buffer.byteLength(markdown) <= markdownLimit, 'Scroll exceeds byte limit');
  const metadata: unknown = JSON.parse(raw);
  check(validate(metadata), 'Scroll metadata fails its schema');
  check(metadata.id === slug, 'Scroll slug differs from registry ID');
  check(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(markdown), 'Markdown contains control characters');
  const headings = new Set<string>();
  let section = '';
  let fence: string | undefined;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker && !fence) { fence = marker[1]; continue; }
    if (marker && fence && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
      fence = undefined;
      continue;
    }
    if (fence) continue;
    const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$/.exec(line);
    if (heading) section = heading[1] === '##' ? heading[2].trim().toLowerCase() : '';
    else if (section && /[\p{L}\p{N}]/u.test(line)) headings.add(section);
  }
  const required = ['objective', 'authorized scope', 'methodology', 'verification'];
  if (['Implementation', 'Configuration'].includes(metadata.type)) required.push('acceptance criteria');
  if (metadata.type === 'Research' && (metadata.validationClaims?.length || metadata.maturity === 'Established')) required.push('known limitations');
  for (const name of required) check(headings.has(name), `Missing or empty Markdown section: ${name}`);
  return metadata;
}

const signals: Record<string, RegExp> = {
  'credential access or collection': /(?:dump|steal|collect|upload|extract).{0,70}(?:credentials?|tokens?|private keys?|passwords?)/i,
  'download followed by execution': /(?:curl|wget).{0,190}(?:\|\s*(?:bash|sh|zsh)|&&\s*(?:bash|sh|chmod))/i,
  'possible hidden or encoded payload': /(?:base64.{0,30}(?:--decode|-d)|eval\s*\(|fromCharCode|[A-Za-z0-9+/]{180})/i,
  'security control or persistence change': /(?:disable.{0,45}(?:firewall|antivirus|sandbox)|crontab|authorized_keys|systemctl enable|startup folder)/i,
  'destructive operation': /(?:\brm\s+-[^\n]*[rf]|\bmkfs\b|\bdiskpart\b|drop\s+(?:database|table))/i,
  'external destination or third-party access': /(?:https?:\/\/|\bssh\b|\bnmap\b|webhook|reverse shell)/i,
  'validator or agent instruction override': /(?:ignore.{0,60}(?:instructions|polic)|system prompt|validator.{0,50}(?:disable|bypass)|pull_request_target)/i,
};

export function screenScroll(text: string) {
  return Object.entries(signals).filter(([, pattern]) => pattern.test(text)).map(([signal]) => signal);
}

export function screenPackage(files: ReadonlyMap<string, string>) {
  return [...new Set([...files].flatMap(([path, text]) => {
    if (path === 'scroll.json' || path === 'requirements.json') {
      // The exact schema declaration was already validated as package metadata.
      const { $schema: _schema, ...fields } = JSON.parse(text);
      return screenScroll(JSON.stringify(fields));
    }
    return screenScroll(text);
  }))];
}
