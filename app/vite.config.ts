import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Servie sous /pc-ui/ par nginx (prefixe retire vers le service) : les actifs se referencent sous ce
// prefixe, et le service les sert aussi a la racine pour l'acces direct au port 4320.
export default defineConfig({
  plugins: [react()],
  base: '/pc-ui/',
  server: { port: 5175, proxy: { '/health': 'http://127.0.0.1:4320', '/pc-ui/health': 'http://127.0.0.1:4320' } },
  build: { outDir: 'dist', emptyOutDir: true },
});
