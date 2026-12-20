import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        // The knowledge vault's MCP server is a second program: agents start it with `node`, outside Electron.
        input: { index: resolve(__dirname, 'src/main/index.ts'), 'knowledge-mcp': resolve(__dirname, 'src/main/knowledge/mcp-main.ts') }
      }
    }
  },
  preload: { plugins: [externalizeDepsPlugin()] },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()]
  }
})
