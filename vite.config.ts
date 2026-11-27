import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: {
    // three.js pèse à lui seul ~550 ko minifié : pas la peine d'avertir pour ça.
    chunkSizeWarningLimit: 800,
  },
  test: {
    // Les tests tournent dans Node, sans navigateur ni GPU :
    // on ne teste que ce qui ne dépend pas de WebGL.
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
