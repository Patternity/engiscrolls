import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, win32 } from 'node:path';
import { randomUUID } from 'node:crypto';
import { check } from './github';

export type FeedbackMode = 'disabled' | 'ask' | 'automatic';
export type PublicationMode = 'disabled' | 'ask';
export interface Preferences { feedback: FeedbackMode; publication: PublicationMode }
interface PreferenceFile { version: 1; accounts: Record<string, Partial<Preferences>> }
const defaultModes: Preferences = { feedback: 'ask', publication: 'ask' };
const empty = (): PreferenceFile => ({ version: 1, accounts: {} });
const accountId = /^[1-9][0-9]{0,15}$/;

export function preferencesHome(env = process.env, platform = process.platform, home = homedir()) {
  if (env.ENGISCROLLS_HOME) {
    const paths = platform === 'win32' ? win32 : { isAbsolute, resolve };
    check(paths.isAbsolute(env.ENGISCROLLS_HOME), 'ENGISCROLLS_HOME must be absolute');
    return paths.resolve(env.ENGISCROLLS_HOME);
  }
  if (platform === 'win32') return win32.join(env.LOCALAPPDATA || win32.join(home, 'AppData', 'Local'), 'EngiScrolls');
  return join(home, '.engiscrolls');
}

export function parsePreferences(text: string): PreferenceFile | undefined {
  try {
    const file = JSON.parse(text);
    if (!file || file.version !== 1 || Object.keys(file).some(key => !['version', 'accounts'].includes(key)) ||
      !file.accounts || Array.isArray(file.accounts) || typeof file.accounts !== 'object') return;
    if (JSON.stringify(file) !== text.trim() && hasDuplicateKeys(text)) return;
    for (const [id, value] of Object.entries<Record<string, unknown>>(file.accounts)) {
      if (!accountId.test(id) || !Number.isSafeInteger(Number(id)) || !value || Array.isArray(value) || typeof value !== 'object') return;
      if (Object.keys(value).some(key => !['feedback', 'publication'].includes(key))) return;
      if ('feedback' in value && !['disabled', 'ask', 'automatic'].includes(value.feedback as string)) return;
      if ('publication' in value && !['disabled', 'ask'].includes(value.publication as string)) return;
    }
    return file;
  } catch { return; }
}

// The format contains only objects and enum strings. Count parsed property
// names to detect duplicate keys even if their spelling uses JSON escapes.
function hasDuplicateKeys(text: string) {
  const values = text.match(/"(?:[^"\\]|\\.)*"\s*:/g) ?? [];
  const file = JSON.parse(text);
  return values.length !== 2 + Object.keys(file.accounts).length +
    Object.values(file.accounts).reduce<number>((sum, value) => sum + Object.keys(value as object).length, 0);
}

export async function assertPreferenceLocation(home: string, workspace: string) {
  const inside = (parent: string, child: string) => {
    const rest = relative(parent, child);
    return rest === '' || (!rest.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')) && rest !== '..' && !isAbsolute(rest));
  };
  check(!inside(resolve(workspace), resolve(home)), 'Keep ENGISCROLLS_HOME outside the active project');
  // Resolve existing ancestors to catch traversal through a symlink.
  const { realpath } = await import('node:fs/promises');
  const actualWorkspace = await realpath(workspace);
  let ancestor = resolve(home);
  for (;;) {
    try {
      check(!inside(actualWorkspace, await realpath(ancestor)), 'Keep ENGISCROLLS_HOME outside the active project');
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = resolve(ancestor, '..');
      if (parent === ancestor) throw error;
      ancestor = parent;
    }
  }
}

async function trustedPath(path: string, directory: boolean) {
  const stat = await lstat(path);
  return (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1) &&
    (!process.getuid || (stat.uid === process.getuid() && (stat.mode & 0o022) === 0)) &&
    (directory || stat.size <= 64 * 1024);
}

async function readFileForHome(home: string) {
  const path = join(home, 'preferences.json');
  try {
    if (await trustedPath(home, true) && await trustedPath(path, false)) return parsePreferences(await readFile(path, 'utf8'));
  } catch { /* Missing or untrusted preferences carry no authorization. */ }
}

export async function preferencesFor(home: string, id: number): Promise<Preferences> {
  const file = await readFileForHome(home);
  return { ...defaultModes, ...file?.accounts[String(id)] };
}

// Reading for authorization treats an invalid file as "ask". Writing must not
// silently replace it, because that would discard other accounts' settings.
async function existingPreferences(path: string) {
  let text: string;
  try { text = await readFile(path, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty();
    throw error;
  }
  const file = parsePreferences(text);
  check(file, 'Existing preferences.json is invalid or unsupported; review or remove it before changing preferences');
  return file;
}

export async function setPreference(home: string, id: number, scope: keyof Preferences, value?: FeedbackMode) {
  check(accountId.test(String(id)) && Number.isSafeInteger(id), 'Invalid authenticated account ID');
  check(value === undefined || (scope === 'feedback' ? ['ask', 'automatic', 'disabled'] : ['ask', 'disabled']).includes(value),
    'Unsupported preference');
  await mkdir(home, { recursive: true, mode: 0o700 });
  check(await trustedPath(home, true), 'Preferences directory must be owned and protected');
  const path = join(home, 'preferences.json');
  try { check(await trustedPath(path, false), 'Preferences file must be owned and protected'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const lock = join(home, 'preferences.lock');
  try { await mkdir(lock, { mode: 0o700 }); }
  catch (error) {
    check((error as NodeJS.ErrnoException).code !== 'EEXIST',
      'Another preference update is running or a stale preferences.lock remains; remove it after checking');
    throw error;
  }
  try {
    const file = await existingPreferences(path);
    const settings = { ...file.accounts[id] };
    if (value === undefined) delete settings[scope];
    else if (scope === 'feedback') settings.feedback = value;
    else if (value !== 'automatic') settings.publication = value;
    if (Object.keys(settings).length) file.accounts[id] = settings;
    else delete file.accounts[id];
    const pending = join(home, 'preferences-' + randomUUID() + '.tmp');
    try {
      await writeFile(pending, JSON.stringify(file, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      await rename(pending, path);
    } finally { await rm(pending, { force: true }); }
  } finally { await rm(lock, { recursive: true, force: true }); }
}
