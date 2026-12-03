import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Judge sandbox (R5): the same UI components, with @forge/bridge swapped for an in-memory stand-in (sandbox/bridge.js).
// Static output for GitHub Pages; relative base so it works under /<repo>/.
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: here('./sandbox'),
  base: './',
  plugins: [react()],
  resolve: { alias: { '@forge/bridge': here('./sandbox/bridge.js') } },
  server: { fs: { allow: [here('..')] } },
  build: { outDir: here('./sandbox-dist'), emptyOutDir: true, sourcemap: false },
});
