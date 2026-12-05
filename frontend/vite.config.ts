/// <reference types="vitest/config" />
import { rmSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

/** The mock API's service worker is for development only: keep it out of real builds. */
function dropMockWorker(mockApi: boolean): Plugin {
  return {
    name: 'drop-mock-worker',
    apply: 'build',
    closeBundle() {
      if (!mockApi) rmSync(resolve(import.meta.dirname, 'dist/mockServiceWorker.js'), { force: true })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname)
  return {
    plugins: [react(), dropMockWorker(env.VITE_MOCK_API === '1')],
    test: {
      environment: 'jsdom',
      setupFiles: ['src/test/setup.ts'],
    },
  }
})
