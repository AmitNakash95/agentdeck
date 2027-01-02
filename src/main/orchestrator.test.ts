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

describe('when a task counts as finished', () => {
  /** A queue task under way for session `s`, started long enough ago. */
  const underWay = (o: Orchestrator, s: Session, more = {}) => {
    o.add([task('q')])
    Object.assign((o as unknown as { state: { tasks: object[] } }).state.tasks[0], { status: 'running', sessionId: s.id, startedAt: Date.now() - 1e6, ...more })
  }

  it('is done when it changed no files, though the repository has a check', async () => {
    const run = vi.fn(async () => ({ ok: true, output: '' }))
    const s = session('w')
    const { o } = setup([s], { repoCheck: { '/r': 'npm test' } }, { changedFiles: async () => [], runCheck: run })
    underWay(o, s)
    await o.tick()
    await o.tick()
    expect(o.queue().tasks[0].status).toBe('done')
    expect(run).not.toHaveBeenCalled()
  })

  it('still takes the report of an agent that was quiet so long it counted as finished before saying anything', async () => {
    const config = temp()
    vi.stubEnv('CLAUDE_CONFIG_DIR', config)
    const s = session('r')
    const dir = join(config, 'projects', s.worktree.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(dir, { recursive: true })
    const says = (type: string, text: string) => writeFileSync(join(dir, 'c.jsonl'), JSON.stringify({ type, message: { content: text } }) + '\n', { flag: 'a' })
    says('user', 'q')
    const { o } = setup([s])
    underWay(o, s)
    await o.tick()
    expect(o.queue().tasks[0]).toMatchObject({ status: 'done', report: '' })
    says('assistant', 'All done.')
    await o.tick()
    expect(o.queue().tasks[0].report).toBe('All done.')
    // What is said in a later conversation is not the task's report.
    says('assistant', 'And you are welcome.')
    await o.tick()
    expect(o.queue().tasks[0].report).toBe('All done.')
    vi.unstubAllEnvs()
  })

  it('checks again when only the content of a file changed', async () => {
    const dir = temp()
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@e.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir })
    git('init', '-q', '-b', 'main')
    writeFileSync(join(dir, 'a'), 'one\n')
    git('add', '.')
    git('commit', '-qm', 'i')
    writeFileSync(join(dir, 'new'), 'bad')
    const first = await fingerprint(dir)
    expect(await fingerprint(dir)).toBe(first)
    writeFileSync(join(dir, 'new'), 'yes')
    const second = await fingerprint(dir)
    expect(second).not.toBe(first)
    writeFileSync(join(dir, 'a'), 'two\n')
    const third = await fingerprint(dir)
    writeFileSync(join(dir, 'a'), 'six\n')
    expect(new Set([first, second, third, await fingerprint(dir)]).size).toBe(4)
  })

  it('counts an attempt only when the agent heard about it, and survives a log it cannot write', async () => {
    let idle = true
    const s = session('1')
    const { o, tell } = setup([s], { repoCheck: { '/r': 'x' } }, { runCheck: async () => (Object.assign(s, { attention: idle ? 'done' : undefined }), { ok: false, output: '' }) })
    idle = false
    await o.checks()
    await settle()
    expect(s.check).toEqual({ state: 'failed', attempts: 0 })
    expect(tell).not.toHaveBeenCalled()
    s.attention = 'done'
    s.worktree = join(temp(), 'archived meanwhile')
    idle = true
    await o.checks()
    await settle()
    expect(s.check).toEqual({ state: 'failed', attempts: 0 })
  })

  it('starts over when a failed task is approved again', async () => {
    const { o } = setup([session('lead')], {}, { uncommitted: async () => true })
    o.add([{ ...task('w'), parent: 'lead' }])
    const t = (o as unknown as { state: { tasks: Record<string, unknown>[] } }).state.tasks[0]
    Object.assign(t, { status: 'failed', error: 'x', reminded: 1, sessionId: 'gone', startedAt: 1, report: 'old' })
    o.approve(t.id as string)
    expect(o.queue().tasks[0]).toEqual(expect.objectContaining({ status: 'queued' }))
    for (const k of ['error', 'reminded', 'sessionId', 'startedAt', 'report']) expect(t[k], k).toBeUndefined()
  })
})

describe('the task queue', () => {
  it('does not start a task removed while another was starting, and never starts one twice after a crash', async () => {
    const { o, create, files } = setup([], { maxParallel: 5 })
    const saved = () => JSON.parse(readFileSync(files.queue, 'utf8')).tasks.map((t: { status: string }) => t.status)
    let during: string[] = []
    create.mockImplementationOnce(async () => {
      during = saved()
      o.remove(o.queue().tasks[1].id)
      return session('first')
    })
    o.add([task('one'), task('two')])
    await o.advance()
    expect(create).toHaveBeenCalledTimes(1)
    expect(during).toEqual(['running', 'queued'])
    // The app ended while it was starting: the next one says so.
    const left = JSON.parse(readFileSync(files.queue, 'utf8'))
    delete left.tasks[0].sessionId
    writeFileSync(files.queue, JSON.stringify(left))
    const next = new Orchestrator({ list: () => [], isLive: () => true, canTell: () => true, tell: async () => {}, create, changed: () => {}, teamDir: () => temp() }, () => DEFAULT_SETTINGS, files)
    await next.advance()
    expect(next.queue().tasks[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('closed while this was starting') })
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('tells a lead about finished subtasks also after a restart', async () => {
    const lead = session('lead', { status: 'running', attention: undefined })
    const worker = session('w')
    const { o, files, teamDir } = setup([lead, worker], {}, { uncommitted: async () => false })
    o.add([{ ...task('w'), parent: 'lead' }])
    Object.assign((o as unknown as { state: { tasks: object[] } }).state.tasks[0], { status: 'running', sessionId: 'w', startedAt: 1 })
    await o.tick()
    expect(o.queue().tasks[0].status).toBe('done')
    Object.assign(lead, { status: 'waiting', attention: 'done' })
    const tell = vi.fn(async () => {})
    const next = new Orchestrator({ list: () => [lead, worker], isLive: () => true, canTell: () => true, tell, create: vi.fn(), changed: () => {}, teamDir: () => teamDir }, () => DEFAULT_SETTINGS, files, { changedFiles: async () => [], fingerprint: async () => 'v', runCheck: async () => ({ ok: true, output: '' }) })
    await next.tick()
    expect(tell).toHaveBeenCalledWith('lead', expect.stringContaining('1 of the subtasks'))
  })

  it('opens with saved files that hold something else', async () => {
    for (const [queue, history] of [['null', 'null'], ['{"tasks":[null,{"id":1}]}', '{}'], ['[]', '[null]']]) {
      const { files } = setup([])
      writeFileSync(files.queue, queue)
      writeFileSync(files.history, history)
      const o = new Orchestrator({ list: () => [session('1')], isLive: () => true, canTell: () => false, tell: async () => {}, create: vi.fn(), changed: () => {}, teamDir: () => temp() }, () => DEFAULT_SETTINGS, files, { changedFiles: async () => [], fingerprint: async () => '', runCheck: async () => ({ ok: true, output: '' }) })
      await o.tick()
      expect(o.queue().tasks).toEqual([])
    }
  })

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

  it('says why a task failed when its agent exited with an error or its session is gone', async () => {
    const sessions: Session[] = []
    const { o } = setup(sessions, { maxParallel: 2 })
    o.add([task('crashed'), task('gone')])
    await o.advance()
    Object.assign(sessions[0], { status: 'exited', exitCode: 3 })
    sessions.splice(1, 1)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    await o.advance()
    clock.mockRestore()
    expect(o.queue().tasks.map((t) => [t.status, t.error])).toEqual([
      ['failed', 'The agent stopped with an error (exit code 3).'],
      ['failed', 'Its session was removed before it finished.']
    ])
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

describe('a swarm', () => {
  const start = async (settings: Partial<Settings> = {}) => {
    const sessions = [session('lead', { status: 'running', attention: undefined })]
    let tokens = 0
    const stop = vi.fn(async (_id: string) => {})
    const paused = vi.fn()
    const made = setup(sessions, { maxParallel: 4, swarmTokens: 0, swarmMinutes: 0, ...settings }, {
      metrics: () => ({ tokens: { input: (tokens += 100), output: 0, cacheWrite: 0, cacheRead: 0 } }),
      uncommitted: async () => false
    })
    Object.assign((made.o as unknown as { host: Host }).host, { stop, swarmPaused: paused })
    made.o.add([{ ...task('api'), parent: 'lead' }, { ...task('form'), parent: 'lead' }])
    await made.o.tick()
    await made.o.tick()
    return { ...made, sessions, stop, paused }
  }

  it('shows its members, takes the person\'s messages, pauses and stops', async () => {
    const { o, sessions, stop, teamDir } = await start()
    await o.tick()
    const [view] = o.views()
    expect(view.members.map((m) => m.state)).toEqual(['working', 'working', 'working'])
    o.say('lead', 'all', 'Keep the API stable')
    expect(o.views()[0].messages.map((m) => m.text)).toContain('Keep the API stable')
    expect(() => o.say('lead', 'nobody', 'x')).toThrow(/takes no more messages/)
    sessions[1].status = 'waiting'
    sessions[1].attention = 'input'
    sessions[2].status = 'exited'
    expect(o.views()[0].members.map((m) => m.state)).toEqual(['working', 'needs you', 'stopped'])
    sessions[1].attention = 'done'
    expect(o.views()[0].members[1].state).toBe('waiting for a peer') // an unread message
    await o.stopSwarm('lead')
    expect(o.views()[0].use?.paused).toBe('you')
    expect(stop.mock.calls.map((c) => c[0])).toEqual(['lead', sessions[1].id])
    o.allowMore('lead')
    expect(o.views()[0].use?.paused).toBeUndefined()
    o.say('gone', 'all', 'x')
    await o.stopSwarm('gone')
    o.pauseSwarm('gone')
    o.allowMore('gone')
    expect(teamDir).toBeTruthy()
  })

  it('pauses at the token limit and tells you once', async () => {
    const { o, paused } = await start({ swarmTokens: 50 })
    await o.tick()
    await o.tick()
    expect(o.views()[0].use?.paused).toBe('tokens')
    expect(paused).toHaveBeenCalledTimes(1)
  })
})

describe('a held group', () => {
  it('is not started while the others are, until it is resumed', async () => {
    const { o, create } = setup([], { maxParallel: 4 })
    o.add([task('one'), task('two')])
    o.add([task('three')])
    const [one, two, three] = o.queue().tasks
    expect(one.batch).toBe(two.batch)
    expect(three.batch).not.toBe(one.batch)
    o.hold([one.id, two.id], true)
    await o.tick()
    expect(create).toHaveBeenCalledTimes(1)
    o.hold([one.id, two.id], false)
    await o.tick()
    expect(create).toHaveBeenCalledTimes(3)
  })
})

describe('a lead that split its job', () => {
  let ahead = 0
  const later = async (o: Orchestrator) => {
    const at = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue((ahead = Math.max(ahead, at) + 60_000))
    await o.tick()
    clock.mockRestore()
  }

  it('stays open until its workers are done, without holding their slot', async () => {
    const sessions: Session[] = []
    const { o } = setup(sessions, { maxParallel: 1 }, { uncommitted: async () => false })
    o.add([task('lead')])
    await o.advance()
    const lead = sessions[0]
    o.add([{ ...task('part'), parent: lead.id }])
    Object.assign(lead, { status: 'waiting', attention: 'done' })
    await later(o)
    expect(o.queue().tasks.map((t) => t.status)).toEqual(['running', 'running'])
    Object.assign(sessions[1], { status: 'exited', exitCode: 0 })
    await later(o)
    expect(o.queue().tasks.map((t) => t.status)).toEqual(['running', 'done'])
    await later(o)
    expect(o.queue().tasks[0].status).toBe('done')
  })

  it('is closed when its session ends, whatever its workers are doing', async () => {
    const sessions: Session[] = []
    const { o } = setup(sessions)
    o.add([task('lead')])
    await o.advance()
    o.add([{ ...task('part'), parent: sessions[0].id }], 'proposed')
    Object.assign(sessions[0], { status: 'exited', exitCode: 0 })
    await later(o)
    expect(o.queue().tasks[0].status).toBe('done')
  })

  it('has its held workers released when you resume the swarm', async () => {
    const sessions = [session('lead', { status: 'running', attention: undefined })]
    const { o } = setup(sessions, { maxParallel: 1, swarmTokens: 0, swarmMinutes: 0 })
    o.add([{ ...task('api'), parent: 'lead' }, { ...task('form'), parent: 'lead' }])
    await o.tick()
    await o.tick()
    o.hold(o.queue().tasks.map((t) => t.id), true)
    o.pauseSwarm('lead')
    o.allowMore('lead')
    expect(o.queue().tasks.some((t) => t.held)).toBe(false)
  })
})
