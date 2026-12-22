import { spawnSync } from 'node:child_process';
import { check as requireValue } from '../github';

/** Detached OpenPGP signature by the key with this exact fingerprint, from the gpg home of the process. */
export function signBytes(bytes: Buffer, fingerprint: string) {
  requireValue(/^(?:[A-F0-9]{40}|[A-F0-9]{64})$/.test(fingerprint), 'Expected an explicit OpenPGP fingerprint');
  const result = spawnSync('gpg', ['--local-user', fingerprint, '--armor', '--detach-sign', '--output', '-'], {
    input: bytes, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], timeout: 120_000,
  });
  requireValue(result.status === 0 && result.stdout.startsWith('-----BEGIN PGP SIGNATURE-----'), 'OpenPGP signing failed');
  return result.stdout;
}
