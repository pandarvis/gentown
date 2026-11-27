import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: {
    // three.js (~550 ko minifié), Leaflet (~150 ko) et proj4 (~100 ko) : application
    // locale, pas la peine d'avertir pour ça.
    chunkSizeWarningLimit: 1000,
  },
  test: {
    // Les tests tournent dans Node, sans navigateur ni GPU :
    // on ne teste que ce qui ne dépend pas de WebGL.
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
