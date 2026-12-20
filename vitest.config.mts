import { defineConfig } from 'vitest/config'

// Unit tests for the main process's pure logic (no Electron, no native modules).
// Integration lives in `npm run smoke` (real PTYs and git) and `npm run test:team` (real servers in Docker).
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    restoreMocks: true
  }
})
