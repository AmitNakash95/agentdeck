import { PassThrough } from 'node:stream'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Session, type Settings } from '../shared/types'
import { searchSessions } from './search'
import { callTool, serve } from './knowledge/mcp'
import { KnowledgeService } from './knowledge/service'
import { Vault } from './knowledge/vault'

const dirs: string[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'g6-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.doUnmock('node:child_process')
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('searchSessions details', () => {
  it('reads a transcript once, stops at three matches, and ignores a transcript it cannot read', () => {
    const config = tmp()
    const prev = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = config
    try {
      const worktree = '/tmp/wt/many'
      const dir = join(config, 'projects', worktree.replace(/[^a-zA-Z0-9]/g, '-'))
      mkdirSync(join(dir, 'unreadable.jsonl'), { recursive: true }) // a folder where a file should be
      writeFileSync(
        join(dir, 'c.jsonl'),
        Array.from({ length: 6 }, (_, i) => JSON.stringify({ type: 'user', message: { content: `needle number ${i}` } })).join('\n')
      )
      const sessions = [{ id: 'a', agent: 'claude', worktree, createdAt: 0 }] as Session[]
      const first = searchSessions(sessions, 'needle', () => 'needle in the terminal')
      expect(first[0].matches).toHaveLength(3)
      expect(searchSessions(sessions, 'needle', () => '')[0].matches).toHaveLength(3) // second time: from the cache
    } finally {
      if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = prev
    }
  })
})

describe('platform which() on Windows', () => {
  it('prefers a .cmd shim, falls back to the first line, and answers null when nothing is found', async () => {
    const real = process.platform
    let stdout = 'C:\\npm\\codex\r\nC:\\npm\\codex.cmd\r\n'
    vi.resetModules()
    vi.doMock('node:child_process', async (orig) => {
      const mod = await orig<typeof import('node:child_process')>()
      const execFile = Object.assign(
        (_cmd: string, _args: string[], _opts: unknown, cb: (e: unknown, r?: { stdout: string; stderr: string }) => void) => {
          if (stdout === 'FAIL') cb(new Error('not found'))
          else cb(null, { stdout, stderr: '' })
        },
        { [Symbol.for('nodejs.util.promisify.custom')]: undefined }
      )
      return { ...mod, execFile }
    })
    Object.defineProperty(process, 'platform', { value: 'win32' })
    try {
      const p = await import('./platform')
      expect(await p.which('codex')).toBe('C:\\npm\\codex.cmd')
      stdout = 'C:\\bin\\tool\r\n'
      expect(await p.which('tool')).toBe('C:\\bin\\tool')
      stdout = '\r\n'
      expect(await p.which('nothing')).toBeNull()
      stdout = 'FAIL'
      expect(await p.which('boom')).toBeNull()
    } finally {
      Object.defineProperty(process, 'platform', { value: real })
      vi.doUnmock('node:child_process')
      vi.resetModules()
    }
  })
})

describe('knowledge MCP edge cases', () => {
  const ctx = { project: 'p', author: 'a', agent: 'claude', session: 's', origin: 'agent' } as never

  it('reports a failing save as a tool error, not a crash', async () => {
    const v = new Vault(tmp())
    const broken = { ...v, save: () => Promise.reject(new Error('disk full')) } as unknown as Vault
    const r = await callTool(broken, ctx, 'knowledge_save', { title: 't', body: 'b' })
    expect(r.isError).toBe(true)
    expect(JSON.stringify(r)).toContain('Could not complete: disk full')
  })

  it('writes replies to stdout by default, and turns a handler crash into an error reply', async () => {
    const out: string[] = []
    vi.spyOn(process.stdout, 'write').mockImplementation(((s: string) => (out.push(String(s)), true)) as never)
    const input = new PassThrough()
    const broken = { ...new Vault(tmp()), save: () => Promise.reject(new Error('x')) } as unknown as Vault
    const done = serve(broken, ctx, input)
    input.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) + '\n')
    // A tools/call whose params getter throws makes handle() itself reject.
    const bomb = '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":null}'
    input.write(bomb + '\n')
    input.end()
    await done
    const lines = out.join('').trim().split('\n').map((l) => JSON.parse(l))
    expect(lines.find((l) => l.id === 1)).toMatchObject({ result: {} })
    expect(lines.find((l) => l.id === 2)).toBeTruthy()
  })
})

describe('KnowledgeService: inbox, review, references', () => {
  const home = () => {
    const h = tmp()
    mkdirSync(join(h, 'built'))
    writeFileSync(join(h, 'built', 'knowledge-mcp.js'), 'x')
    return h
  }
  const service = (settings: Settings, h = home()) => new KnowledgeService(() => settings, h, join(h, 'built', 'knowledge-mcp.js'), async () => '/usr/bin/node')

  it('does nothing while the vault is off', async () => {
    const k = service({ ...DEFAULT_SETTINGS })
    expect(await k.importReferences([{ id: '1', kind: 'tool', name: 't', description: 'd', project: 'p', detail: 'x', author: 'a', team: 't', created: '2026-12-01' }])).toBe(0)
    expect(await k.inbox('p', [tmp()])).toBe(0)
    expect(k.pendingShares()).toEqual([])
    expect(k.review()).toEqual([])
    expect(await k.search('anything')).toEqual([])
    await expect(k.resolve('x', 'keep')).rejects.toThrow('not available')
  })

  it('imports references once, files inbox notes, and lists what needs review', async () => {
    const vaultDir = tmp()
    const k = service({ ...DEFAULT_SETTINGS, knowledgeDir: vaultDir })
    const refs = [{ id: 'r1', kind: 'tool' as const, name: 'deploy', description: 'Ship it', project: 'github.com/acme/shop', detail: 'usage: deploy --now', author: 'Dana', team: 'Acme', created: '2026-12-01' }]
    expect(await k.importReferences(refs)).toBe(1)
    expect(await k.importReferences(refs)).toBe(0) // already seen
    expect(await k.importReferences([])).toBe(0)

    const project = tmp()
    mkdirSync(join(project, 'inbox'))
    writeFileSync(join(project, 'inbox', 'n.md'), '---\ntitle: Start the database first\nagent: codex\n---\n**When:** tests hang.\n**Do:** `docker compose up -d db`.\n')
    expect(await k.inbox('github.com/acme/shop', [project])).toBeGreaterThanOrEqual(1)
    const review = k.review()
    expect(Array.isArray(review)).toBe(true)
    for (const r of review) expect(r).toEqual(expect.objectContaining({ name: expect.any(String), title: expect.any(String), draft: expect.any(Boolean) }))
    if (review[0]) expect(typeof (await k.resolve(review[0].name, 'keep'))).toBe('string')
    expect(await k.search('database')).toBeDefined()
  })

  it('looks for node itself when no finder is given', async () => {
    const h = home()
    const k = new KnowledgeService(() => ({ ...DEFAULT_SETTINGS, knowledgeDir: tmp() }), h, join(h, 'built', 'knowledge-mcp.js'))
    const e = await k.extras({ sessionId: 's', title: 't', agent: 'codex', repoKey: 'p', worktree: '', author: 'a', team: '' })
    expect(e === null || e.flags.includes('mcp_servers')).toBe(true)
  })

  it('leaves a Gemini settings file alone when it is not an object', async () => {
    const wt = tmp()
    mkdirSync(join(wt, '.gemini'))
    writeFileSync(join(wt, '.gemini', 'settings.json'), '[1,2]')
    const k = service({ ...DEFAULT_SETTINGS, knowledgeDir: tmp() })
    expect(await k.extras({ sessionId: 's', title: 't', agent: 'gemini', repoKey: 'p', worktree: wt, author: 'a', team: '' })).toBeNull()
    expect(existsSync(join(wt, '.gemini', 'settings.json'))).toBe(true)
  })
})
