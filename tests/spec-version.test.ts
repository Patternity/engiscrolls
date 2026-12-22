import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { currentSpecVersion, specDocument, specReleases, specSourceDirectory, specVersions } from '../src/spec-version';

test('every published specification has release notes, documents and a schema; links resolve to the newest release', () => {
  const index = JSON.parse(readFileSync('schemas/index.json', 'utf8')) as { manifest: string[] };
  assert.deepEqual([...specVersions].sort(), [...index.manifest].sort());
  assert.equal(currentSpecVersion, specVersions[0]);
  for (const version of specVersions) {
    const release = specReleases[version];
    assert.ok(release, `release notes for ${version}`);
    assert.ok(existsSync(`schemas/manifest/${version}/schema.json`), `schema for ${version}`);
    for (const file of Object.keys(release.documents)) assert.ok(existsSync(`${specSourceDirectory(version)}/${file}`), `${version}/${file}`);
  }
  assert.equal(specDocument('community-trust.md'), `specification/${specVersions.find(version => 'community-trust.md' in specReleases[version].documents)}/community-trust.md`);
  assert.throws(() => specDocument('missing.md'));
  // No site source may pin a specification version outside the release registry.
  for (const file of ['src/main.tsx', 'src/AgentView.tsx', 'src/resolution.ts', 'src/PackageDetail.tsx', 'vite.config.ts']) {
    assert.equal(/['"`/ ]\d+\.\d+\.\d+['"`/.]/.exec(readFileSync(file, 'utf8'))?.[0], undefined, file);
  }
});
