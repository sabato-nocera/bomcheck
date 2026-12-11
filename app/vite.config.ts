import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' lets the same build run at https://<user>.github.io/<repo>/.
export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'iife' },
  build: { license: true, target: 'es2022', chunkSizeWarningLimit: 2500 },
});
