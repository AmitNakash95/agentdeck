import { defineConfig } from 'vitest/config'

// Unit tests for the main process's pure logic (no Electron, no native modules).
// Integration lives in `npm run smoke` (real PTYs and git), `npm run smoke:app` (the real window) and `npm run test:team` (real servers in Docker).
export default defineConfig({
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
    restoreMocks: true,
    // Many tests run real git (worktrees, clones, pushes). On a busy CI runner, Windows above all, a few of those pass
    // locally in a second and take over the 5 s default there, failing the badge for no reason. A real hang still fails.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: 'v8',
      // The logic unit tests can reach. Electron wiring (index.ts, menus, tray, windows), PTY sessions, the team
      // backends and the updater's Electron half need a real app or real servers: `npm run smoke` and `npm run test:team`.
      // mcp-main.ts is the 16-line process entry of the knowledge server (its logic is in mcp.ts, tested over a stream). The dialogs (Confirm, Save learning, Review, Settings, Team) with their own component tests (jsdom) count too; the other screens are exercised by `npm run smoke:app`.
      include: ['src/main/**/*.ts', 'src/shared/**/*.ts', 'src/renderer/src/{Confirm,LearningDialog,Review,Savers,SettingsDialog,TeamDialog}.tsx'],
      exclude: [
        '**/*.test.{ts,tsx}',
        'src/main/index.ts',
        'src/main/menu.ts',
        'src/main/tray.ts',
        'src/main/sessions.ts',
        'src/main/kit.ts',
        'src/main/agents.ts',
        'src/main/team/ssh.ts',
        'src/main/team/setup.ts',
        'src/main/knowledge/mcp-main.ts',
        // The 16-line process entry of the local lessons server, same reason as knowledge/mcp-main.ts: its logic is in mcp.ts, tested over a stream.
        'src/main/team/mcp-main.ts'
      ],
      reporter: ['text-summary', 'text', 'json-summary'],
      thresholds: { lines: 98, functions: 98, branches: 88, statements: 98 }
    }
  }
})
