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
      if (!existsSync('dist/community.json')) writeFileSync('dist/community.json', JSON.stringify({
        version: 1, generatedAt: '', projects: { status: 'unavailable', projects: [] }, repos: {}, authors: {}, byScroll: {},
      }));
      await writeScrollPages('dist');
    },
  }],
});
