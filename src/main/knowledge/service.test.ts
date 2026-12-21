import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../shared/types'
import { agentCommand } from '../commands'
import { KnowledgeService, type Who } from './service'

let home: string
let vaultDir: string
let settings: Settings
const script = () => join(home, 'built', 'knowledge-mcp.js')
const who: Who = { sessionId: 'ab12-cd', title: 'fix checkout', agent: 'claude', repoKey: 'github.com/acme/shop', worktree: '', author: 'Amit', team: 'Acme' }
const make = (node: string | null = '/usr/bin/node') => new KnowledgeService(() => settings, home, script(), async () => node)

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'kh-'))
  vaultDir = join(home, 'vault')
  mkdirSync(vaultDir)
  mkdirSync(join(home, 'built'))
  writeFileSync(script(), 'console.log("server")')
  settings = { ...DEFAULT_SETTINGS, knowledgeDir: vaultDir }
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

describe('KnowledgeService', () => {
  it('is off until a folder is chosen', async () => {
    settings = { ...DEFAULT_SETTINGS }
    const k = make()
    expect(k.enabled).toBe(false)
    expect(k.vault()).toBeNull()
    expect(await k.extras(who)).toBeNull()
    expect(await k.status()).toMatchObject({ enabled: false, notes: 0 })
    expect(await k.importLessons('Acme', [])).toBe(0)
    k.writeDigest('x', [])
    await k.sync()
  })

  it('gives Claude Code a config file that starts the notes server, and tells it to use it', async () => {
    const e = (await make().extras(who))!
    const file = /--mcp-config '([^']+)'/.exec(e.flags)![1]
    const cfg = JSON.parse(readFileSync(file, 'utf8')).mcpServers['agentdeck-knowledge']
    expect(cfg.command).toBe('/usr/bin/node')
    expect(cfg.args).toEqual(expect.arrayContaining(['--vault', vaultDir, '--project', 'github.com/acme/shop', '--author', 'Amit', '--session', 'fix checkout', '--team', 'Acme']))
    expect(cfg.args[0]).toBe(join(home, 'mcp', 'knowledge-mcp.js'))
    expect(readFileSync(cfg.args[0], 'utf8')).toBe('console.log("server")')
    // On Windows the command is a PowerShell line that starts with "& ".
    const line = agentCommand('claude', '/bin/claude', false, home, 'do it', undefined, e).replace(/^& /, '')
    expect(line).toMatch(/^'\/bin\/claude' --mcp-config '[^']+' --append-system-prompt ".*knowledge_search.*" 'do it'$/)
    // The same for a local model run through Claude Code.
    expect((await make().extras({ ...who, agent: 'ollama' }))!.flags).toContain('--mcp-config')
  })

  it('gives Codex the server as -c settings, valid TOML', async () => {
    const e = (await make().extras({ ...who, agent: 'codex' }))!
    expect(e.flags).toContain(`-c 'mcp_servers.agentdeck-knowledge.command="/usr/bin/node"'`)
    expect(e.flags).toMatch(/-c 'mcp_servers\.agentdeck-knowledge\.args=\["[^']*knowledge-mcp\.js","--vault"/)
    expect(agentCommand('codex', '/bin/codex', true, home, undefined, undefined, e)).toContain(`-c 'mcp_servers.agentdeck-knowledge.command="/usr/bin/node"' -c`)
    expect(agentCommand('codex', '/bin/codex', true, home, undefined, undefined, e)).toMatch(/ resume --last$/)
    expect(agentCommand('codex', '/bin/codex', false, home, 'go', 'gpt', e)).toMatch(/--model 'gpt' -c .* 'go'$/)
  })

  it('leaves the command alone for Gemini, a plain shell, no node, or no built script', async () => {
    expect(await make().extras({ ...who, agent: 'shell' })).toBeNull()
    expect(await make(null).extras(who)).toBeNull()
    expect(await new KnowledgeService(() => settings, home, join(home, 'missing.js'), async () => '/n').extras(who)).toBeNull()
    expect(agentCommand('gemini', '/bin/gemini', false, home, 'hi').replace(/^& /, '')).toBe(`'/bin/gemini' --prompt-interactive 'hi'`)
    expect(agentCommand('claude', '/bin/claude', false, home)).not.toContain('--mcp-config')
  })

  it('passes the embedding model when search by meaning is on, and refreshes the copied script', async () => {
    settings = { ...settings, knowledgeEmbeddings: true }
    const k = make()
    const first = JSON.parse(readFileSync(/--mcp-config '([^']+)'/.exec((await k.extras(who))!.flags)![1], 'utf8')).mcpServers['agentdeck-knowledge'].args as string[]
    expect(first.slice(-4)).toEqual(['--embed-url', expect.stringMatching(/^http:\/\/[\w.]+:11434$/), '--embed-model', 'bge-m3'])
    writeFileSync(script(), 'console.log("server v2, longer")')
    expect(readFileSync(k.installScript()!, 'utf8')).toContain('v2')
  })

  it('brings team lessons in as notes once, writes the digest, and reports its state', async () => {
    const k = make()
    const lesson = { id: 'l1', repo: 'github.com/acme/shop', text: 'Run `make db` first.\nIt waits for the port.', author: 'Dana', session: 'ci', agent: 'claude', createdAt: '2026-11-02T09:00:00Z' }
    expect(await k.importLessons('Acme', [lesson])).toBe(1)
    expect(await make().importLessons('Acme', [lesson])).toBe(0) // a new process remembers
    const dir = join(home, 'ctx')
    mkdirSync(dir)
    k.writeDigest('github.com/acme/shop', [dir])
    expect(readFileSync(join(dir, 'KNOWLEDGE.md'), 'utf8')).toContain('[lesson] Run `make db` first')
    expect(await k.status()).toMatchObject({ enabled: true, notes: 1, projects: 1, agentsReady: true, embeddings: 'off' })
    expect(existsSync(join(vaultDir, 'AgentDeck', 'Start here.md'))).toBe(true)
    await k.sync()
    expect((await make(null).status()).problem).toMatch(/node/)
  })

  it('says so when the folder is gone, and when no model answers', async () => {
    settings = { ...settings, knowledgeDir: join(home, 'gone'), knowledgeEmbeddings: true }
    const k = make()
    expect((await k.status()).problem).toMatch(/does not exist/)
    expect(await k.importLessons('Acme', [])).toBe(0)
    k.writeDigest('x', [])
    settings = { ...settings, knowledgeDir: vaultDir, knowledgeModel: 'no-such-model' }
    const prev = globalThis.fetch
    globalThis.fetch = (async () => new Response('nope', { status: 404 })) as typeof fetch
    try {
      expect(await make().status()).toMatchObject({ embeddings: 'unavailable' })
    } finally {
      globalThis.fetch = prev
    }
  })
})

describe('opt-in', () => {
  it('with no folder chosen it touches nothing: no files, no flags, no server', async () => {
    const h = mkdtempSync(join(tmpdir(), 'off-'))
    mkdirSync(join(h, 'built'))
    writeFileSync(join(h, 'built', 'knowledge-mcp.js'), 'x')
    const k = new KnowledgeService(() => ({ ...DEFAULT_SETTINGS }), h, join(h, 'built', 'knowledge-mcp.js'), async () => '/usr/bin/node')
    for (const agent of ['claude', 'codex', 'gemini', 'ollama'] as const) expect(await k.extras({ ...who, agent })).toBeNull()
    await k.sync()
    await k.status()
    expect(await k.importLessons('Acme', [{ id: '1', repo: 'r', text: 'x y', author: 'a', session: '', agent: 'claude', createdAt: '2026-01-01T00:00:00Z' }])).toBe(0)
    expect(k.pendingShares()).toEqual([])
    expect(readdirSync(h)).toEqual(['built'])
    expect(DEFAULT_SETTINGS.knowledgeDir).toBe('')
    expect(DEFAULT_SETTINGS.knowledgeEmbeddings).toBe(false)
    expect(agentCommand('claude', '/bin/claude', false, h)).not.toMatch(/mcp|KNOWLEDGE|knowledge/)
    rmSync(h, { recursive: true, force: true })
  })
})

describe('the vault is an extra copy, never the only one', () => {
  const agentCtx = { project: 'github.com/acme/shop', author: 'Amit', agent: 'claude', session: 'fix checkout', team: 'Acme', origin: 'agent' as const }
  const lesson = { id: 'L1', repo: 'github.com/acme/shop', text: 'Start the db first. Then run the tests.', author: 'Sam', session: 's', agent: 'codex', createdAt: '2026-01-01T00:00:00Z' }

  it('offers the lessons an agent wrote straight into the vault, and only those, to the project store', async () => {
    const k = make()
    const v = k.vault()!
    await v.save({ title: 'Reset the cache after deploys', body: '**When:** stale pages. **Do:** clear it.', type: 'lesson' }, agentCtx)
    await v.save({ title: 'We chose Postgres', body: 'Because of JSON support and tooling.', type: 'decision' }, agentCtx)
    await v.save({ title: 'No project here', body: 'A lesson about nothing in particular.', type: 'lesson' }, { ...agentCtx, project: '' })
    // Written by hand in Obsidian: no agent, so it stays in the vault.
    await v.save({ title: 'My own scribble', body: 'Something only I wanted to remember.', type: 'lesson' }, { ...agentCtx, agent: '' })
    // A lesson that came from the team is already in the primary store.
    await k.importLessons('Acme', [lesson])
    expect(k.pendingLessons().map((n) => n.title)).toEqual(['Reset the cache after deploys'])
  })

  it('sends a lesson once, and does not bring it back as a second note', async () => {
    const k = make()
    await k.vault()!.save({ title: 'Reset the cache after deploys', body: '**When:** stale pages. **Do:** clear it.', type: 'lesson' }, agentCtx)
    const [n] = k.pendingLessons()
    k.markShared(n.id, 'team-lesson-1')
    expect(k.pendingLessons()).toEqual([])
    expect(make().pendingLessons()).toEqual([])
    // The same lesson now arrives from the primary store: it is not imported again.
    const back = { ...lesson, id: 'team-lesson-1', text: 'Reset the cache after deploys\n**When:** stale pages. **Do:** clear it.' }
    expect(await make().importLessons('Acme', [back])).toBe(0)
    expect(make().vault()!.notes().map((n) => n.title)).toEqual(['Reset the cache after deploys'])
  })

  it('offers nothing while the vault is off, or broken', async () => {
    settings = { ...DEFAULT_SETTINGS }
    expect(make().pendingLessons()).toEqual([])
    settings = { ...DEFAULT_SETTINGS, knowledgeDir: join(home, 'missing') }
    expect(make().pendingLessons()).toEqual([])
  })
})

describe('suggested lessons and decisions in the vault', () => {
  const lesson = { id: 'S1', repo: 'github.com/acme/shop', text: 'Start the db first. Then run the tests.', author: 'Sam', session: 's', agent: 'codex', createdAt: '2026-01-01T00:00:00Z' }
  const ctx = { project: 'github.com/acme/shop', author: 'Amit', agent: 'claude', session: 'fix checkout', team: 'Acme', origin: 'agent' as const }

  it('imports only approved lessons: a suggested or rejected one is not written into the vault', async () => {
    const k = make()
    expect(await k.importLessons('Acme', [{ ...lesson, status: 'suggested' }, { ...lesson, id: 'S2', text: 'Another rejected thing here.', status: 'rejected' }])).toBe(0)
    expect(k.vault()!.notes()).toEqual([])
    // once a person approves it, the next import brings it in
    expect(await k.importLessons('Acme', [lesson])).toBe(1)
  })

  it('offers project decisions (and only those) for the history, once each', async () => {
    const k = make()
    const v = k.vault()!
    await v.save({ title: 'We chose Postgres', body: 'Because of JSON support and tooling.', type: 'decision' }, ctx)
    await v.save({ title: 'Reset the cache after deploys', body: '**When:** stale pages. **Do:** clear it.', type: 'lesson' }, ctx)
    await v.save({ title: 'A decision about nothing', body: 'No project on this note at all.', type: 'decision' }, { ...ctx, project: '' })
    const [n] = k.pendingDecisions()
    expect(k.pendingDecisions().map((x) => x.title)).toEqual(['We chose Postgres'])
    k.markAudited(n.id)
    expect(k.pendingDecisions()).toEqual([])
    expect(make().pendingDecisions()).toEqual([]) // a new process remembers
  })

  it('offers no decisions while the vault is off', () => {
    settings = { ...DEFAULT_SETTINGS }
    expect(make().pendingDecisions()).toEqual([])
  })
})
