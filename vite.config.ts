import { copyFileSync, cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { writeScrollPages } from './scripts/scroll-pages';

export default defineConfig({
  base: './',
  plugins: [{
    name: 'versioned-schema-assets',
    async closeBundle() {
      cpSync('schemas', 'dist/schemas', { recursive: true });
      mkdirSync('dist/specification', { recursive: true });
      cpSync('specification/v2', 'dist/specification/2.0.0', { recursive: true });
      cpSync('specification/v2.1', 'dist/specification/2.1.0', { recursive: true });
      copyFileSync('specification/README.md', 'dist/specification/1.0.0.md');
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
