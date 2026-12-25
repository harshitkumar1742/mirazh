import { defineConfig } from 'vite';

// Chunking for first load (render/perf owner): three, the post chain (postprocessing + N8AO) and the
// Rapier wasm (base64-inlined in the -compat build, ~2 MB) each get their own long-cacheable chunk.
// main.ts dynamic-imports render/renderer and physics/physics at the top of boot, so the browser
// fetches and parses them in parallel while the loading sheet is up.
export default defineConfig({
  server: { port: 5173, open: false },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4500, // rapier-compat inlines its wasm as base64 (4.3 MB, lazy)
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'rapier', test: /node_modules[\\/]@dimforge/, priority: 20 },
            { name: 'post', test: /node_modules[\\/](postprocessing|n8ao)/, priority: 10 },
            { name: 'three', test: /node_modules[\\/]three[\\/]/, priority: 30 /* first, so the post group can't swallow it */ },
          ],
        },
      },
    },
  },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
});
