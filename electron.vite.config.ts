import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        // The knowledge vault's MCP server, and every local session's save_lesson/team_lessons server, are second
        // programs: agents start them with `node`, outside Electron.
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'knowledge-mcp': resolve(__dirname, 'src/main/knowledge/mcp-main.ts'),
          'lessons-mcp': resolve(__dirname, 'src/main/team/mcp-main.ts')
        }
      }
    }
  },
  preload: { plugins: [externalizeDepsPlugin()] },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()]
  }
})
