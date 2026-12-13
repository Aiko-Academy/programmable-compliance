import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The bundle is served under the host's injected mount prefix and also at the root for direct access to
// port 4320; the assets are referenced relative to the page URL so they hold under any prefix.
export default defineConfig({
  plugins: [react()],
  base: './',
  server: { port: 5175, proxy: { '/health': 'http://127.0.0.1:4320' } },
  build: { outDir: 'dist', emptyOutDir: true },
});
