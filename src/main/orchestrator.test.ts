import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Session, type Settings } from '../shared/types'
import { CHECK_LOG, changedFiles, fingerprint, MAX_CHECK_ATTEMPTS, Orchestrator, runCheck, SUBTASKS_FILE, type Host } from './orchestrator'
import { cleanProposals, overlapsOf, readView, searchHistory } from './parallel'
import { freeSlot, portEnv } from './ports'
import { callTool } from './team/mcp'
import type { Team } from './team'

const temp = () => mkdtempSync(join(tmpdir(), 'agentdeck-orch-'))
const session = (id: string, patch: Partial<Session> = {}) =>
  ({ id, title: `task ${id}`, agent: 'claude', repo: '/r', repoKey: 'h/o/r', branch: `agent/${id}`, baseBranch: 'main', worktree: temp(), status: 'waiting', attention: 'done', teamId: 'personal', ...patch }) as Session

function setup(sessions: Session[], settings: Partial<Settings> = {}, deps: Record<string, unknown> = {}) {
  const home = temp()
  const teamDir = join(home, 'team')
  mkdirSync(teamDir)
  const tell = vi.fn(async (_id: string, _line: string) => {})
  let n = 0
  const create = vi.fn(async () => {
    const s = session(`q${++n}`, { status: 'running', attention: undefined })
    sessions.push(s)
    return s
  })
  const host: Host = { list: () => sessions, isLive: () => true, canTell: (s) => s.status === 'waiting' && s.attention === 'done', tell, create, changed: () => {}, teamDir: () => teamDir }
  const all = { ...DEFAULT_SETTINGS, ...settings }
  const files = { queue: join(home, 'queue.json'), history: join(home, 'history.json') }
  const o = new Orchestrator(host, () => all, files, { changedFiles: async () => ['a.ts'], fingerprint: async () => 'v1', runCheck: async () => ({ ok: true, output: '' }), ...deps })
  return { o, tell, create, teamDir, files }
}

const task = (title: string) => ({ repo: '/r', agent: 'claude' as const, title, prompt: title })
const settle = () => new Promise((r) => setTimeout(r, 20))

describe('parallel work', () => {
  it('gives each session its own ports and names', () => {
    expect(freeSlot([{ slot: 0 }, { slot: 2 }])).toBe(1)
    expect(portEnv({ id: 'ab', slot: 2 })).toEqual({ AGENTDECK_SLOT: '2', AGENTDECK_PORT: '4120', AGENTDECK_SUFFIX: 'ad_ab' })
  })

  it('finds the files two sessions both changed, and tells each agent through its view', async () => {
    expect(overlapsOf(['a', 'b'], [{ sessionId: '2', title: 'x', files: ['b', 'c'] }])).toEqual([{ sessionId: '2', title: 'x', files: ['b'] }])
    const sessions = [session('1'), session('2')]
    const { o, teamDir } = setup(sessions)
    await o.scan()
    expect(sessions[0].overlaps?.[0].files).toEqual(['a.ts'])
    expect(readView(teamDir, '1').others[0]).toMatchObject({ title: 'task 2', shared: ['a.ts'] })
  })

  it('searches earlier reports', () => {
    const h = (title: string, at: number) => ({ sessionId: title, repo: 'r', title, branch: 'b', agent: 'claude', report: title, files: [], at })
    expect(searchHistory([h('flaky login test', 1), h('billing', 2)], 'login').map((x) => x.title)).toEqual(['flaky login test'])
    expect(searchHistory([h('a', 1), h('b', 2)], '')[0].title).toBe('b')
  })
})

describe('the done check', () => {
  it('sends a failure to the agent, gives up after a few, and tries again when asked', async () => {
    let version = 0
    const s = session('1')
    const { o, tell } = setup([s], { repoCheck: { '/r': 'npm test' } }, { fingerprint: async () => `v${++version}`, runCheck: async () => ({ ok: false, output: 'boom' }) })
    for (let i = 0; i < MAX_CHECK_ATTEMPTS + 2; i++) {
      await o.checks()
      await settle()
    }
    expect(s.check).toEqual({ state: 'gave-up', attempts: MAX_CHECK_ATTEMPTS })
    expect(tell).toHaveBeenCalledTimes(MAX_CHECK_ATTEMPTS)
    expect(readFileSync(join(s.worktree, CHECK_LOG), 'utf8')).toContain('boom')
    o.recheck('1')
    expect(s.check).toBeUndefined()
  })

  it('runs once per change and records a pass', async () => {
    const run = vi.fn(async () => ({ ok: true, output: '' }))
    const s = session('1')
    const { o } = setup([s], { repoCheck: { '/r': 'true' } }, { runCheck: run })
    await o.checks()
    await settle()
    await o.checks()
    expect(run).toHaveBeenCalledTimes(1)
    expect(s.check?.state).toBe('passed')
  })

  it('runs a real command and reads a real repository', async () => {
    const dir = temp()
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir })
    git('init', '-q', '-b', 'main')
    git('-c', 'user.email=t@e.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'i', '--allow-empty')
    const before = await fingerprint(dir)
    writeFileSync(join(dir, 'new.ts'), 'x')
    expect(await changedFiles(dir, 'main')).toEqual(['new.ts'])
    expect(await fingerprint(dir)).not.toBe(before)
    expect((await runCheck('echo hello', dir, {})).output).toContain('hello')
    expect((await runCheck('exit 3', dir, {})).ok).toBe(false)
  })
})

describe('the task queue', () => {
  it('runs no more than allowed, starts the next when one finishes, and keeps the queue', async () => {
    const sessions: Session[] = []
    const { o, create, files } = setup(sessions, { maxParallel: 2 })
    o.add([task('a'), task('b'), task('c')])
    await o.advance()
    expect(create).toHaveBeenCalledTimes(2)
    Object.assign(sessions[0], { status: 'waiting', attention: 'done' })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    await o.advance()
    clock.mockRestore()
    expect(create).toHaveBeenCalledTimes(3)
    expect(o.queue().tasks.map((t) => t.status)).toEqual(['done', 'running', 'running'])
    expect(JSON.parse(readFileSync(files.queue, 'utf8')).tasks).toHaveLength(3)
  })

  it('marks a queued task private, so its prompt is not shared as a title, but not a ticket', async () => {
    const { o, create } = setup([], { maxParallel: 2 })
    o.add([task('fix the leak'), { ...task('ENG-1 Login'), ticket: 'ENG-1' }])
    await o.advance()
    const inputs = create.mock.calls.map((c) => (c as unknown[])[0])
    expect(inputs[0]).toMatchObject({ title: 'fix the leak', privateTitle: true })
    expect(inputs[1]).not.toHaveProperty('privateTitle')
  })

  it('marks a queued session started by an earlier version private, unless it was renamed', async () => {
    const sessions: Session[] = []
    const { o } = setup(sessions, { maxParallel: 2 })
    // The fake host titles what it starts 'task q1' and 'task q2' and sets no flag, as earlier versions did.
    o.add([task('task q1'), task('renamed since')])
    await o.advance()
    await o.tick()
    expect(sessions.map((s) => s.privateTitle)).toEqual([true, undefined])
  })

  it('does not count a task done when it was stopped, or the app closed under it', async () => {
    const sessions: Session[] = []
    const { o } = setup(sessions, { maxParallel: 2 })
    o.add([task('cut'), task('finished')])
    await o.advance()
    Object.assign(sessions[0], { status: 'exited', attention: undefined })
    Object.assign(sessions[1], { status: 'exited', attention: 'done' })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    await o.advance()
    clock.mockRestore()
    expect(o.queue().tasks.map((t) => [t.status, t.error])).toEqual([['failed', 'Stopped before it finished.'], ['done', undefined]])
  })

  it('starts nothing while paused', async () => {
    const { o, create } = setup([])
    o.add([task('a')])
    o.pause(true)
    await o.advance()
    expect(create).not.toHaveBeenCalled()
  })

  it('holds what an agent proposes until you approve, then tells the parent', async () => {
    const parent = session('p')
    const sessions = [parent]
    const { o, create, tell, teamDir } = setup(sessions)
    const reply = await callTool({ dir: teamDir } as Team, { repo: 'h/o/r', agent: 'claude', session: 'p' }, 'propose_tasks', { tasks: [{ title: 'docs', prompt: 'write docs' }, { title: '' }] })
    expect(reply.content[0].text).toContain('1 task(s) proposed')
    await o.tick()
    expect(o.queue().tasks[0]).toMatchObject({ status: 'proposed', parent: 'p', baseBranch: 'agent/p' })
    expect(create).not.toHaveBeenCalled()
    o.approve(o.queue().tasks[0].id)
    await o.advance()
    Object.assign(sessions[1], { status: 'exited', exitCode: 0 })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    await o.tick()
    clock.mockRestore()
    expect(readFileSync(join(parent.worktree, SUBTASKS_FILE), 'utf8')).toContain('## docs (done')
    expect(tell).toHaveBeenCalledWith('p', expect.stringContaining(SUBTASKS_FILE))
    expect(existsSync(join(teamDir, 'inbox'))).toBe(true)
  })

  it('cuts proposals to the limits', () => {
    expect(cleanProposals(Array.from({ length: 20 }, () => ({ title: 'a\nb', prompt: 'p' })))).toHaveLength(10)
    expect(cleanProposals('nope')).toEqual([])
  })
})
