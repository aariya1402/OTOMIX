/// <reference types="vitest" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  resolve: {
    alias: {
      '@otomix/core': resolve(__dirname, '../core/dist/index.js'),
      '@otomix/workers': resolve(__dirname, '../workers/dist/browser.js'),
    },
  },
  optimizeDeps: {
    include: ['@otomix/core', '@otomix/workers'],
  },
  build: {
    commonjsOptions: {
      include: [/packages[\\/]core[\\/]dist/, /node_modules/],
      transformMixedEsModules: true,
    },
  },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:8080', '/audio': 'http://127.0.0.1:8080' } },
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    globals: true
  }
})
