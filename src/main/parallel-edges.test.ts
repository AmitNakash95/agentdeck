import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Session, type Settings } from '../shared/types'
import { checkEnvironment, printed } from './environment'
import { logError } from './log'
import { Orchestrator, type Host } from './orchestrator'
import { drainInbox, readView, writeView } from './parallel'
import { sanitize } from './settings'
import { callTool } from './team/mcp'
import type { Team } from './team'

const temp = () => mkdtempSync(join(tmpdir(), 'agentdeck-edge-'))
const ctx = { repo: 'h/o/r', agent: 'claude' as const, session: 's1' }
const session = (patch: Partial<Session> = {}) =>
  ({ id: 'p', title: 'parent', agent: 'claude', repo: '/r', repoKey: 'r', branch: 'b', baseBranch: 'main', worktree: temp(), status: 'waiting', attention: 'done', ...patch }) as Session

function make(sessions: Session[], settings: Partial<Settings> = {}, create: Host['create'] = async () => session({ id: 'q' })) {
  const home = temp()
  let idle = true
  const tell = vi.fn(async () => {})
  const host: Host = { list: () => sessions, isLive: () => true, canTell: () => idle, tell, create, changed: vi.fn(), teamDir: () => home }
  const all = { ...DEFAULT_SETTINGS, ...settings }
  const o = new Orchestrator(host, () => all, { queue: join(home, 'q.json'), history: join(home, 'h.json') }, { changedFiles: async () => [], fingerprint: async () => '', runCheck: async () => ({ ok: true, output: '' }) })
  return { o, tell, home, busy: (v: boolean) => (idle = !v) }
}
const task = { repo: '/r', agent: 'claude' as const, title: 't', prompt: 'p' }

describe('agent tools for parallel work', () => {
  it('says who else is here and what they found, and nothing when alone', async () => {
    const dir = temp()
    const team = { dir } as Team
    expect((await callTool(team, ctx, 'parallel_work', {})).content[0].text).toContain('No other sessions')
    expect((await callTool(team, ctx, 'recall', { query: 'x' })).content[0].text).toContain('Nothing found')
    writeView(dir, 's1', {
      others: [{ title: 'other', branch: 'agent/o', files: ['a.ts'], shared: ['a.ts'] }, { title: 'idle', branch: 'agent/i', files: [], shared: [] }],
      history: [{ sessionId: 'x', repo: 'r', title: 'flaky', branch: 'b', agent: 'claude', report: 'the database must be up', files: [], at: 0 }]
    })
    expect((await callTool(team, ctx, 'parallel_work', {})).content[0].text).toContain('you both changed a.ts')
    expect((await callTool(team, ctx, 'recall', { query: 'database' })).content[0].text).toContain('the database must be up')
    expect((await callTool(team, ctx, 'propose_tasks', { tasks: [] })).isError).toBe(true)
  })

  it('ignores a broken proposal file and a missing view', () => {
    const dir = temp()
    expect(drainInbox(dir)).toEqual([])
    mkdirSync(join(dir, 'inbox'))
    writeFileSync(join(dir, 'inbox', 'bad.json'), '{')
    expect(drainInbox(dir)).toEqual([])
    expect(readView(dir, 'none').others).toEqual([])
  })
})

describe('queue edges', () => {
  it('records why a start failed, retries on approval, and removes', async () => {
    const { o } = make([], {}, async () => Promise.reject(new Error('no such branch')))
    o.add([task, { ...task, agent: 'shell' }, { ...task, prompt: ' ' }])
    expect(o.queue().tasks).toHaveLength(1)
    await o.advance()
    const [t] = o.queue().tasks
    expect(t).toMatchObject({ status: 'failed', error: 'no such branch' })
    o.approve(t.id)
    expect(o.queue().tasks[0].status).toBe('queued')
    o.approve('nope')
    o.remove(t.id)
    expect(o.queue().tasks).toEqual([])
  })

  it('stops at the token limit until resumed', async () => {
    const create = vi.fn(async () => session({ id: 'q' }))
    const { o } = make([], { queueTokenBudget: 1 }, create)
    o.add([task])
    ;(o as unknown as { state: { spentTokens: number } }).state.spentTokens = 5
    await o.advance()
    expect(create).not.toHaveBeenCalled()
    o.pause(false)
    await o.advance()
    expect(create).toHaveBeenCalled()
  })

  it('tells a busy parent later, and counts a vanished session as failed', async () => {
    const parent = session()
    const { o, tell, busy } = make([parent])
    o.add([{ ...task, parent: 'p' }])
    await o.advance()
    busy(true)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    await o.tick()
    expect(tell).not.toHaveBeenCalled()
    busy(false)
    await o.tick()
    clock.mockRestore()
    expect(tell).toHaveBeenCalledOnce()
    expect(o.queue().tasks[0].status).toBe('failed')
    o.recheck('p')
    o.recheck('nobody')
  })
})

describe('small edges', () => {
  it('keeps one older log when the file grows large', () => {
    const dir = temp()
    writeFileSync(join(dir, 'agentdeck.log'), 'x'.repeat(1_000_001))
    logError(dir, 'main', 'fills it')
    expect(readFileSync(join(dir, 'agentdeck.log.1'), 'utf8')).toContain('fills it') // moved aside, line and all
    logError(dir, 'main', 'after rotation')
    expect(statSync(join(dir, 'agentdeck.log.1')).size).toBeGreaterThan(1_000_000)
    expect(readFileSync(join(dir, 'agentdeck.log'), 'utf8')).toContain('after rotation')
    expect(() => logError(join(dir, 'agentdeck.log', 'x'), 'main', 'unwritable')).not.toThrow()
  })

  it('reports gh that is installed but signed out, using the default checks too', async () => {
    const out = await checkEnvironment(async () => '/bin/x', async () => false, async () => '/bin/agent', async () => '')
    expect(out.find((c) => c.id === 'gh')).toMatchObject({ ok: false, fix: 'gh auth login' })
    const signedIn = await checkEnvironment(async () => '/bin/x', undefined, async () => null)
    expect(signedIn.find((c) => c.id === 'claude')?.ok).toBe(false)
  })

  it('says when an agent is installed but not signed in, and only when the CLI says so', async () => {
    const answers: Record<string, string> = { "auth status": '{ "loggedIn": false }', 'login status': 'Not logged in' }
    const check = (read: (c: string) => Promise<string>) => checkEnvironment(async () => '/bin/x', async () => true, async () => '/bin/agent', read)
    const out = await check(async (c) => Object.entries(answers).find(([status]) => c.endsWith(status))?.[1] ?? '')
    expect(out.find((c) => c.id === 'claude')).toMatchObject({ ok: false, label: 'Claude Code (not signed in)', fix: 'claude auth login', command: true })
    expect(out.find((c) => c.id === 'codex')).toMatchObject({ ok: false, fix: 'codex login' })
    expect(out.find((c) => c.id === 'gemini')?.ok).toBe(true)
    const unsure = await check(async () => "error: unknown command 'auth'")
    expect(unsure.filter((c) => !c.ok)).toEqual([])
  })

  it('reads what a status command wrote, also when it fails', async () => {
    expect(await printed('echo signed-out')).toContain('signed-out')
    expect(await printed('echo not-logged-in; exit 1')).toContain('not-logged-in')
  }, 30_000)

  it('keeps only sound queue settings and commands', () => {
    const s = sanitize({ maxParallel: 99, queueTokenBudget: -1, repoSetup: { '/a': 'npm i', '/b': ' ', '/c': 3 }, repoCheck: { '/a': 'npm test' } })
    expect(s).toMatchObject({ maxParallel: DEFAULT_SETTINGS.maxParallel, queueTokenBudget: 0, repoSetup: { '/a': 'npm i' }, repoCheck: { '/a': 'npm test' } })
    expect(sanitize({ maxParallel: 5, queueTokenBudget: 1000.4 })).toMatchObject({ maxParallel: 5, queueTokenBudget: 1000 })
  })
})

describe('what earlier sessions concluded', () => {
  it('is kept from the transcript, updated in place, and shown to the others only', async () => {
    const config = temp()
    vi.stubEnv('CLAUDE_CONFIG_DIR', config)
    const a = session({ id: 'a', title: 'first', ran: true })
    const b = session({ id: 'b', title: 'second' })
    const transcript = join(config, 'projects', a.worktree.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(transcript, { recursive: true })
    const say = (text: string) => writeFileSync(join(transcript, 'c.jsonl'), `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`)
    const { o, home } = make([a, b])
    say('The tests need the database.')
    await o.scan()
    await o.scan()
    say('The tests need the database and a seed.')
    await o.scan()
    expect(readView(home, 'b').history.map((h) => h.report)).toEqual(['The tests need the database and a seed.'])
    expect(readView(home, 'a').history).toEqual([])
    vi.unstubAllEnvs()
  })
})

describe('git helpers', () => {
  it('fails plainly on a bad command and on a branch that exists nowhere', async () => {
    const { gitInput, addExistingWorktree } = await import('./git')
    await expect(gitInput(temp(), ['nonsense'], '')).rejects.toThrow()
    await expect(addExistingWorktree(temp(), join(temp(), 'w'), 'nowhere')).rejects.toThrow('No branch nowhere')
  })
})

describe('the real sign-in check', () => {
  it('answers either way without failing', async () => {
    const out = await checkEnvironment(async () => '/bin/x')
    expect(out.map((c) => c.id)).toContain('gh')
  }, 30_000)
})

describe('a worktree on a branch that exists', () => {
  it('takes the local one or origin’s, and says where it is checked out', async () => {
    const { execFileSync } = await import('node:child_process')
    const { addExistingWorktree } = await import('./git')
    const origin = temp()
    const run = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e.com', '-c', 'commit.gpgsign=false', ...a], { cwd })
    run(origin, 'init', '-q', '-b', 'main')
    run(origin, 'commit', '-qm', 'i', '--allow-empty')
    const clone = join(temp(), 'clone')
    run(origin, 'clone', '-q', origin, clone)
    run(origin, 'branch', 'remote-only')
    run(clone, 'branch', 'local-one')
    await addExistingWorktree(clone, join(temp(), 'a'), 'local-one')
    await addExistingWorktree(clone, join(temp(), 'b'), 'remote-only')
    await expect(addExistingWorktree(clone, join(temp(), 'c'), 'main')).rejects.toThrow(/checked out in/)
  })
})

describe('.worktreeinclude that matches nothing ignored', () => {
  it('copies nothing', async () => {
    const { execFileSync } = await import('node:child_process')
    const { copyIncluded } = await import('./worktree-files')
    const dir = temp()
    execFileSync('git', ['init', '-q'], { cwd: dir })
    expect(await copyIncluded(dir, temp())).toEqual([])
    writeFileSync(join(dir, '.worktreeinclude'), 'notes.txt\n')
    expect(await copyIncluded(dir, temp())).toEqual([])
    writeFileSync(join(dir, 'notes.txt'), 'n')
    expect(await copyIncluded(dir, temp())).toEqual([])
  })
})

describe('git that cannot answer', () => {
  it('leaves the session alone rather than failing the tick', async () => {
    const home = temp()
    const s = session({ id: 'q' })
    const sessions: Session[] = []
    const run = vi.fn(async () => ({ ok: true, output: '' }))
    const host: Host = { list: () => sessions, isLive: () => true, canTell: () => true, tell: async () => {}, create: async () => (sessions.push(s), s), changed: () => {}, teamDir: () => home }
    let mark: () => Promise<string> = () => Promise.reject(new Error('gone'))
    const broken = { changedFiles: () => Promise.reject(new Error('gone')), fingerprint: () => mark(), runCheck: run }
    const o = new Orchestrator(host, () => ({ ...DEFAULT_SETTINGS, repoCheck: { '/r': 'true' } }), { queue: join(home, 'q.json'), history: join(home, 'h.json') }, broken)
    o.add([task])
    await o.advance()
    await o.scan()
    await o.checks()
    mark = async () => 'v1'
    await o.checks()
    expect(run).not.toHaveBeenCalled()
    s.status = 'exited'
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    await o.advance()
    clock.mockRestore()
    expect(o.queue().tasks[0].status).toBe('done')
  })
})
