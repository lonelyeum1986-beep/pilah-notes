import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  base: process.env.VITE_BASE_PATH || './',
  root: path.resolve(process.cwd(), 'web'),
  envDir: process.cwd(),
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': path.resolve(process.cwd(), 'packages/shared')
    }
  },
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4180',
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: path.resolve(process.cwd(), 'dist/web'),
    emptyOutDir: true
  }
});
