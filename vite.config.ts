import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    // three (~700 kB) and maplibre-gl (~1 MB) are large by nature; split them so the app shell and
    // each library cache independently, and raise the warning limit to the largest vendor chunk.
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          // GLTF/Draco loaders are only pulled in lazily for PLATEAU 3D Tiles — keep them out of the
          // eagerly loaded three.js chunk
          if (id.includes('/three/examples/')) return 'vendor-three-extras';
          if (id.includes('/three/')) return 'vendor-three';
          if (id.includes('/maplibre-gl/')) return 'vendor-maplibre';
          if (id.includes('/astronomy-engine/')) return 'vendor-astronomy';
          if (id.includes('/react') || id.includes('/scheduler/')) return 'vendor-react';
          if (id.includes('/lucide-react/')) return 'vendor-icons';
          return 'vendor';
        }
      }
    }
  },
  server: {
    cors: true,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    }
  },
  preview: {
    cors: true,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    }
  }
});
