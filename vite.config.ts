import { copyFileSync, cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { writeScrollPages } from './scripts/scroll-pages';
import { specReleases, specSourceDirectory, specVersions } from './src/spec-version';

export default defineConfig({
  base: './',
  plugins: [{
    name: 'versioned-schema-assets',
    async closeBundle() {
      cpSync('schemas', 'dist/schemas', { recursive: true });
      mkdirSync('dist/specification', { recursive: true });
      // Every release with documents is published under its full version, from specification/v<major>[.<minor>].
      for (const version of specVersions.filter(item => Object.keys(specReleases[item]?.documents ?? {}).length)) {
        cpSync(specSourceDirectory(version), 'dist/specification/' + version, { recursive: true });
      }
      // The original 1.0.0 release is a single document at the specification root.
      copyFileSync('specification/README.md', `dist/specification/${specVersions[specVersions.length - 1]}.md`);
      // The 1.0.0 document links to its templates by relative path.
      for (const template of ['SCROLL.template.md', 'scroll.template.json']) {
        copyFileSync('specification/' + template, 'dist/specification/' + template);
      }
      if (!existsSync('dist/community.json')) writeFileSync('dist/community.json', JSON.stringify({
        version: 1, generatedAt: '', projects: { status: 'unavailable', projects: [] }, repos: {}, authors: {}, byScroll: {},
      }));
      await writeScrollPages('dist');
    },
  }],
});
