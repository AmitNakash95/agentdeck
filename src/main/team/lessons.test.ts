import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentCommand } from '../commands'
import { LessonsService, type Who } from './lessons'

let home: string
const script = () => join(home, 'built', 'lessons-mcp.js')
const who: Who = { sessionId: 'ab12-cd', agent: 'claude', repoKey: 'github.com/acme/shop', worktree: '', teamDir: '', teamId: 'default' }
const make = (node: string | null = '/usr/bin/node') => new LessonsService(home, script(), async () => node)

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'lessons-svc-'))
  mkdirSync(join(home, 'built'))
  writeFileSync(script(), 'console.log("server")')
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

describe('LessonsService', () => {
  it('has no dependency on any settings object: there is no vault-style gate', async () => {
    // Unlike KnowledgeService, extras() takes no settings function at all, so there is nothing to turn off.
    const k = make()
    expect(await k.extras(who)).not.toBeNull()
  })

  it('gives Claude Code a config file that starts the lessons server, and tells it to use it', async () => {
    const e = (await make().extras(who))!
    const file = /--mcp-config '([^']+)'/.exec(e.flags)![1]
    const cfg = JSON.parse(readFileSync(file, 'utf8')).mcpServers['agentdeck-lessons']
    expect(cfg.command).toBe('/usr/bin/node')
    expect(cfg.args).toEqual(expect.arrayContaining(['--home', home, '--team-dir', who.teamDir, '--team-id', who.teamId, '--repo', who.repoKey, '--agent', 'claude', '--session', who.sessionId]))
    expect(cfg.args[0]).toBe(join(home, 'mcp', 'lessons-mcp.js'))
    expect(readFileSync(cfg.args[0], 'utf8')).toBe('console.log("server")')
    const line = agentCommand('claude', '/bin/claude', false, home, 'do it', undefined, e).replace(/^& /, '')
    expect(line).toMatch(/^'\/bin\/claude' --mcp-config '[^']+' --append-system-prompt ".*save_lesson.*" 'do it'$/)
    expect((await make().extras({ ...who, agent: 'ollama' }))!.flags).toContain('--mcp-config')
  })

  it('copies the chunks the server requires, so plain node can start it', () => {
    mkdirSync(join(home, 'built', 'chunks'))
    writeFileSync(join(home, 'built', 'chunks', 'team-abc.js'), 'module.exports = "ok"')
    writeFileSync(script(), 'process.stdout.write(require("./chunks/team-abc.js"))')
    expect(execFileSync(process.execPath, [make().installScript()!]).toString()).toBe('ok')
  })

  it('writes to its own session file, separate from the knowledge vault\'s own path', async () => {
    const e = (await make().extras(who))!
    const file = /--mcp-config '([^']+)'/.exec(e.flags)![1]
    expect(file).toContain(join('mcp', 'lessons', ''))
    expect(file).not.toContain(join('mcp', 'sessions', ''))
  })

  it('gives Codex the server as -c settings, valid TOML', async () => {
    const e = (await make().extras({ ...who, agent: 'codex' }))!
    expect(e.flags).toContain(`-c 'mcp_servers.agentdeck-lessons.command="/usr/bin/node"'`)
    expect(e.flags).toMatch(/-c 'mcp_servers\.agentdeck-lessons\.args=\["[^']*lessons-mcp\.js","--home"/)
    expect(agentCommand('codex', '/bin/codex', true, home, undefined, undefined, e)).toContain(`-c 'mcp_servers.agentdeck-lessons.command="/usr/bin/node"' -c`)
  })

  it('merges into .gemini/settings.json under its own key, alongside whatever the knowledge vault already wrote', async () => {
    const worktree = mkdtempSync(join(tmpdir(), 'lessons-wt-'))
    try {
      mkdirSync(join(worktree, '.gemini'))
      writeFileSync(join(worktree, '.gemini', 'settings.json'), JSON.stringify({ mcpServers: { 'agentdeck-knowledge': { command: '/usr/bin/node', args: ['knowledge-mcp.js'] } }, other: true }))
      const e = await make().extras({ ...who, agent: 'gemini', worktree })
      expect(e).toEqual({ flags: '', hint: '' })
      const cfg = JSON.parse(readFileSync(join(worktree, '.gemini', 'settings.json'), 'utf8'))
      expect(cfg.mcpServers['agentdeck-knowledge']).toEqual({ command: '/usr/bin/node', args: ['knowledge-mcp.js'] })
      expect(cfg.mcpServers['agentdeck-lessons'].command).toBe('/usr/bin/node')
      expect(cfg.other).toBe(true)
    } finally {
      rmSync(worktree, { recursive: true, force: true })
    }
  })

  it('leaves a hand-written, invalid .gemini/settings.json alone instead of overwriting it', async () => {
    const worktree = mkdtempSync(join(tmpdir(), 'lessons-wt-'))
    try {
      mkdirSync(join(worktree, '.gemini'))
      writeFileSync(join(worktree, '.gemini', 'settings.json'), 'not json at all')
      expect(await make().extras({ ...who, agent: 'gemini', worktree })).toBeNull()
    } finally {
      rmSync(worktree, { recursive: true, force: true })
    }
  })

  it('leaves the command alone for a plain shell, no node, or no built script', async () => {
    expect(await make().extras({ ...who, agent: 'shell' })).toBeNull()
    expect(await make(null).extras(who)).toBeNull()
    expect(await new LessonsService(home, join(home, 'missing.js'), async () => '/n').extras(who)).toBeNull()
  })

  it('refreshes the copied script when the build changes', async () => {
    const k = make()
    await k.extras(who)
    writeFileSync(script(), 'console.log("server v2, longer")')
    expect(readFileSync(k.installScript()!, 'utf8')).toContain('v2')
  })
})
