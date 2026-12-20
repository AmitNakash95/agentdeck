import { defineConfig } from 'vitest/config'

// Unit tests for the main process's pure logic (no Electron, no native modules).
// Integration lives in `npm run smoke` (real PTYs and git) and `npm run test:team` (real servers in Docker).
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      // The logic unit tests can reach. Electron wiring (index.ts, menus, tray, windows), PTY sessions, the team
      // backends and the updater's Electron half need a real app or real servers: `npm run smoke` and `npm run test:team`.
      include: ['src/main/**/*.ts', 'src/shared/**/*.ts'],
      exclude: ['**/*.test.ts', 'src/main/index.ts', 'src/main/menu.ts', 'src/main/tray.ts', 'src/main/sessions.ts', 'src/main/kit.ts', 'src/main/agents.ts', 'src/main/team/**'],
      reporter: ['text-summary', 'text', 'json-summary'],
      thresholds: { lines: 94, functions: 90, branches: 78, statements: 91 }
    }
  }
})
