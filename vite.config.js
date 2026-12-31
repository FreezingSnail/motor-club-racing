import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        race: fileURLToPath(new URL('./race.html', import.meta.url)),
      },
    },
  },
});
