import { defineConfig } from 'vite';

// For now the game lives on the homepage at /cave/: it is built into the homepage's site folder, which the
// homepage's deploy mirrors to the web host. Built files carry a hash in their names, so browsers never keep a stale
// one; only index.html must not be cached (the homepage's .htaccess sends no-cache for HTML).
export default defineConfig({
  base: '/cave/',
  build: {
    outDir: '../site/cave',
    emptyOutDir: true,
    target: 'es2022',
  },
  server: { port: 5173 },
});
