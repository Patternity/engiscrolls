import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { legacyAddresses } from './src/legacy-addresses';
import { specReleases, specSourceDirectory, specVersions } from './src/spec-version';

export default defineConfig({
  base: './',
  plugins: [{
    name: 'versioned-schema-assets',
    closeBundle() {
      cpSync('schemas', 'dist/schemas', { recursive: true });
      mkdirSync('dist/specification', { recursive: true });
      // Every release with documents is published under its full version, from specification/v<major>[.<minor>].
      for (const version of specVersions.filter(item => Object.keys(specReleases[item]?.documents ?? {}).length)) {
        cpSync(specSourceDirectory(version), 'dist/specification/' + version, { recursive: true });
      }
      // Static pages of the retired registry forward to the certified 3.1 page of the same scroll.
      for (const [id, repositoryId] of Object.entries(legacyAddresses)) {
        const target = `../../../#/s/${repositoryId}`;
        mkdirSync(`dist/scroll/${id}`, { recursive: true });
        writeFileSync(`dist/scroll/${id}/index.html`, `<!doctype html><meta charset="utf-8"><title>EngiScroll</title>` +
          `<meta http-equiv="refresh" content="0; url=${target}"><link rel="canonical" href="${target}"><a href="${target}">Open this EngiScroll</a>\n`);
      }
    },
  }],
});
