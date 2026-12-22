// Runs after the build: copies each built MCP server out as the app does, and starts it with plain node.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'agentdeck-smoke-'))
const servers = { 'lessons-mcp.js': ['--home', dir, '--team-dir', dir, '--repo', 'smoke'], 'knowledge-mcp.js': ['--vault', dir, '--project', 'smoke'] }
try {
  if (existsSync('out/main/chunks')) cpSync('out/main/chunks', join(dir, 'chunks'), { recursive: true })
  for (const [name, args] of Object.entries(servers)) {
    cpSync(join('out/main', name), join(dir, name))
    const input = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`
    const out = execFileSync(process.execPath, [join(dir, name), ...args], { input, encoding: 'utf8', timeout: 20_000 })
    if (!out.includes('"serverInfo"')) throw new Error(`${name} did not answer: ${out}`)
    console.log(`smoke: ${name} starts`)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
