import { readFile } from 'node:fs/promises';
import { createMessage, readKeys, readSignature, verify } from 'openpgp';
import { api, check, shaPattern, type Account, type Commit, type Verification } from './github';

const accountKeys = new Map<number, Promise<string[]>>();
const mergeKeyFingerprints = new Set([
  '968479A1AFF927E37D1A566BB5690EEEBB952194',
  '5DE3E0509C47EA3CF04A42D34AEE18F83AFDEB23',
]);
let mergeKeys: Promise<string[]> | undefined;

async function githubMergeKeys() {
  const armoredKeys = await readFile(new URL('./trust/github-web-flow.asc', import.meta.url), 'utf8');
  const keys = await readKeys({ armoredKeys });
  check(keys.length === mergeKeyFingerprints.size && keys.every(key =>
    mergeKeyFingerprints.has(key.getFingerprint().toUpperCase())), 'Pinned GitHub merge keys differ from expected fingerprints');
  return keys.map(key => key.armor());
}

const accountLogin = /^[A-Za-z0-9-]{1,39}$/;

export async function verifyOpenPgp(record: Verification, keys: string[]) {
  check(record.verified && record.reason === 'valid' && record.payload !== null &&
    record.signature !== null && record.signature.startsWith('-----BEGIN PGP SIGNATURE-----'), 'GitHub-verified OpenPGP signature required');
  check(keys.length > 0, 'No authorized OpenPGP keys');
  const verificationKeys = (await Promise.all(keys.map(armoredKeys => readKeys({ armoredKeys })))).flat();
  const signature = await readSignature({ armoredSignature: record.signature });
  const result = await verify({
    message: await createMessage({ binary: Buffer.from(record.payload, 'utf8') }),
    signature, verificationKeys, format: 'binary',
  });
  check(result.signatures.length === 1, 'Expected one OpenPGP signature');
  try {
    await result.signatures[0].verified;
  } catch {
    throw new Error('Invalid or unauthorized OpenPGP signature');
  }
  return result.signatures[0].keyID.toHex();
}

async function keysForAccount(id: number) {
  const account = await api<Account>(`/user/${id}`);
  check(account.id === id && accountLogin.test(account.login) && account.type === 'User', 'Unexpected signing account');
  const keys = await api<{ raw_key: string | null }[]>(`/users/${account.login}/gpg_keys?per_page=100`);
  check(keys.length < 100, 'Signing key list exceeds supported limit');
  const current = await api<Account>(`/users/${account.login}`);
  check(current.id === id, 'Signing account changed during verification');
  return keys.flatMap(key => key.raw_key ? [key.raw_key] : []);
}

export async function verifyCommit(repository: string, revision: string, accountId: number | 'github-merge') {
  check(shaPattern.test(revision), 'Expected a full commit SHA');
  const commit = await api<Commit>(`${repository}/git/commits/${revision}`);
  check(commit.sha === revision && shaPattern.test(commit.tree.sha), 'Commit identity mismatch');
  check(commit.verification.payload?.startsWith(`tree ${commit.tree.sha}\n`), 'Signed tree mismatch');
  let keys: string[];
  if (accountId === 'github-merge') {
    mergeKeys ??= githubMergeKeys();
    keys = await mergeKeys;
  } else {
    let pending = accountKeys.get(accountId);
    if (!pending) {
      pending = keysForAccount(accountId);
      accountKeys.set(accountId, pending);
      // Do not cache a failed lookup: a transient API error must not decide
      // later signer checks in the same run.
      pending.catch(() => accountKeys.delete(accountId));
    }
    keys = await pending;
  }
  const signer = await verifyOpenPgp(commit.verification, keys);
  return { commit, signer };
}
