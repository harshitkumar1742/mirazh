// Test server for scripted runs (drive-test, mission runs): no HMR, so other agents' edits
// don't reload the page mid-run. `npx vite --config scripts/vite.nohmr.config.mjs` → :5179
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { port: 5179, strictPort: true, hmr: false },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
});
