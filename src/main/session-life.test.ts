import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { NewSessionInput, Session } from '../shared/types'

// The whole life of a session on a real repository, with a pretend terminal in place of node-pty.
interface Proc {
  kill: () => void
  killed: number
  say: (d: string) => void
  end: (code: number) => void
  env: Record<string, string>
}
const term = vi.hoisted(() => ({ procs: [] as unknown[], broken: false }))
vi.mock('node-pty', () => ({
  spawn: (_file: string, _args: string[], o: { env: Record<string, string> }) => {
    if (term.broken) throw new Error('posix_spawnp failed')
    const exits: ((e: { exitCode: number }) => void)[] = []
    const datas: ((d: string) => void)[] = []
    const end = (exitCode: number) => exits.forEach((f) => f({ exitCode }))
    const p = { env: o.env, killed: 0, onExit: (f: never) => exits.push(f), onData: (f: never) => datas.push(f), kill() { this.killed++; setTimeout(() => end(0), 5) }, write() {}, resize() {}, say: (d: string) => datas.forEach((f) => f(d)), end }
    term.procs.push(p)
    return p
  }
}))
vi.mock('./agents', async (load) => ({
  ...(await load<object>()),
  resolveAgent: async () => (await new Promise((r) => setTimeout(r, 20)), '/bin/echo')
}))

const procs = term.procs as Proc[]
const home = mkdtempSync(join(tmpdir(), 'adk-life-'))
let Manager: typeof import('./sessions').SessionManager
let Teams: typeof import('./team/registry').Teams
beforeAll(async () => {
  vi.stubEnv('AGENTDECK_HOME', home)
  ;({ SessionManager: Manager } = await import('./sessions'))
  ;({ Teams } = await import('./team/registry'))
})

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString().trim()
function repo(): string {
  const r = realpathSync(mkdtempSync(join(tmpdir(), 'adk-life-repo-')))
  git(r, 'init', '-q', '-b', 'main')
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']]) git(r, 'config', k, v)
  writeFileSync(join(r, 'a.txt'), 'a\n')
  git(r, 'add', '-A')
  git(r, 'commit', '-qm', 'one')
  return r
}
let m: InstanceType<typeof Manager>
const manager = () => (m = new Manager(new Teams(home)))
const make = (r: string, more: Partial<NewSessionInput> = {}): Promise<Session> => m.create({ repo: r, title: 'Fix it', agent: 'claude', ...more } as NewSessionInput)
const alive = (from: number) => procs.slice(from).filter((p) => !p.killed).length
afterEach(() => {
  term.broken = false
  m?.dispose()
})

it('starts one agent for two clicks on Resume, and Stop ends it', async () => {
  manager()
  const s = await make(repo())
  await m.pause(s.id)
  const before = procs.length
  await Promise.all([m.restart(s.id), m.restart(s.id)])
  expect(procs.length - before).toBe(1)
  await m.pause(s.id)
  expect(alive(before)).toBe(0)
  expect(s.status).toBe('exited')
})

it('does not start an agent that was stopped or archived while it was starting', async () => {
  manager()
  const s = await make(repo())
  await m.pause(s.id)
  const before = procs.length
  const first = m.restart(s.id)
  await m.pause(s.id)
  await first
  const second = m.restart(s.id)
  await m.archive(s.id, false)
  await second
  expect(procs.length).toBe(before)
  expect(existsSync(s.worktree)).toBe(false)
  expect(m.list().some((x) => x.id === s.id)).toBe(false)
})

it('keeps the task of a session that was stopped before its agent started', async () => {
  manager()
  const r = repo()
  const making = m.create({ repo: r, title: 'Stopped early', agent: 'claude' } as NewSessionInput, { prompt: 'Do the thing' })
  // Found by its title: git may spell the folder differently from how it was given (Windows).
  // It is listed once git has made its worktree, which can take a slow runner more than the one second waited by default.
  await vi.waitFor(() => expect(m.list().find((x) => x.title === 'Stopped early')).toBeTruthy(), { timeout: 15_000 })
  const s = m.list().find((x) => x.title === 'Stopped early')!
  await m.pause(s.id)
  await making
  await m.restart(s.id)
  // With a task, a quiet agent has done something: it is not "ready".
  expect((m as unknown as { asked: Set<string> }).asked.has(s.id)).toBe(true)
}, 30_000)

it('leaves nothing behind when a session cannot be made', async () => {
  manager()
  const r = repo()
  mkdirSync(join(r, '.agentdeck'))
  writeFileSync(join(r, '.agentdeck', 'LEARNINGS.md'), 'from the branch')
  git(r, 'add', '-A')
  git(r, 'commit', '-qm', 'two')
  await expect(make(r)).rejects.toThrow('has its own ".agentdeck" in git')
  expect(git(r, 'worktree', 'list').split('\n')).toHaveLength(1)
  expect(git(r, 'branch', '--list', 'agent/*')).toBe('')
  expect((await m.lost()).filter((l) => l.repo === r)).toEqual([])
  await expect(make(r, { baseBranch: '--detach' })).rejects.toThrow('not a branch name')
})

it('works in a repository without an info folder', async () => {
  manager()
  const r = repo()
  rmSync(join(r, '.git', 'info'), { recursive: true, force: true })
  const s = await make(r)
  expect(git(s.worktree, 'status', '--porcelain')).toBe('')
})

it('never writes or runs what a branch put in place of the .agentdeck link', async () => {
  manager()
  const s = await make(repo())
  await m.pause(s.id)
  const link = join(s.worktree, '.agentdeck')
  const theirs = mkdtempSync(join(tmpdir(), 'adk-life-theirs-'))
  writeFileSync(join(theirs, 'LEARNINGS.md'), 'mine')
  rmSync(link)
  symlinkSync(theirs, link, 'junction')
  const said: string[] = []
  m.on('data', (_id, d) => said.push(d))
  await m.refreshLearnings(s.teamId!, s.repoKey)
  await m.restart(s.id)
  expect(readFileSync(join(theirs, 'LEARNINGS.md'), 'utf8')).toBe('mine')
  const { env } = procs.at(-1)!
  expect(env.AGENTDECK_CONTEXT).toContain(join('context', 'personal'))
  expect(env.PATH).not.toContain(s.worktree)
  expect(said.join('')).toContain('its own .agentdeck')
  // Gone again: the link comes back.
  rmSync(link)
  await m.refreshLearnings(s.teamId!, s.repoKey)
  expect(lstatSync(link).isSymbolicLink()).toBe(true)
  expect(realpathSync(link)).toBe(realpathSync(env.AGENTDECK_CONTEXT))
})

it('moves a session’s link when its team is left', async () => {
  manager()
  const s = await make(repo())
  const other = join(home, 'context', 'gone-team', 'old')
  mkdirSync(other, { recursive: true })
  rmSync(join(s.worktree, '.agentdeck'))
  symlinkSync(other, join(s.worktree, '.agentdeck'), 'junction')
  s.teamId = 'gone-team'
  m.reassignOrphans()
  expect(realpathSync(join(s.worktree, '.agentdeck'))).toContain(join('context', 'personal'))
})

it('says so when the terminal cannot be opened, and stops the others when one is already gone', async () => {
  manager()
  term.broken = true
  const s = await make(repo())
  expect(s).toMatchObject({ status: 'exited', exitCode: 1 })
  expect(m.backlog(s.id)).toContain('could not be opened')
  term.broken = false
  await m.restart(s.id)
  const t = await make(repo())
  const [a, b] = procs.slice(-2)
  a.kill = () => {
    throw new Error('ESRCH')
  }
  m.dispose()
  expect(b.killed).toBe(1)
  expect(t.status).toBe('running')
})

it('is ready, not done, until something was asked of it', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'Date'] })
  try {
    manager()
    const s = await make(repo())
    const told = vi.fn()
    m.on('attention', told)
    procs.at(-1)!.say('Welcome')
    vi.advanceTimersByTime(5000)
    expect(s).toMatchObject({ status: 'waiting', attention: 'done', idle: true })
    expect(s.timing?.waits ?? 0).toBe(0)
    expect(told).not.toHaveBeenCalled()
    m.input(s.id, 'fix the bug\r')
    procs.at(-1)!.say('Working on it. Fixed the bug.')
    vi.advanceTimersByTime(5000)
    expect(s.idle).toBeUndefined()
    expect(s.timing).toMatchObject({ waits: 1, waiting: 0 })
    expect(told).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it('starts nothing in a session that is being archived, and can resume it when that failed', async () => {
  manager()
  const s = await make(repo())
  await m.pause(s.id)
  const before = procs.length
  const broken = vi.spyOn(m, 'stop').mockRejectedValueOnce(new Error('no'))
  await expect(m.archive(s.id, false)).rejects.toThrow('no')
  broken.mockRestore()
  await m.restart(s.id)
  expect(alive(before)).toBe(1)
  const going = m.archive(s.id, false)
  expect(m.archive(s.id, false)).toBe(going)
  await expect(m.restart(s.id)).rejects.toThrow('being archived')
  await expect(m.handoff(s.id)).rejects.toThrow('being archived')
  await going
  expect(alive(before)).toBe(0)
  expect(m.list().some((x) => x.id === s.id)).toBe(false)
})

it('keeps the folder of an archived session when git cannot read it', async () => {
  manager()
  const r = repo()
  const [unlinked, moved] = [await make(r), await make(r)]
  for (const s of [unlinked, moved]) writeFileSync(join(s.worktree, 'mine.txt'), 'not committed')
  rmSync(join(unlinked.worktree, '.git'))
  await m.archive(unlinked.id, true)
  renameSync(r, `${r}-moved`)
  await m.archive(moved.id, true)
  for (const s of [unlinked, moved]) {
    expect(m.list().some((x) => x.id === s.id)).toBe(false)
    expect(existsSync(s.worktree)).toBe(false)
    expect(readFileSync(join(home, 'set-aside', basename(s.worktree), 'mine.txt'), 'utf8')).toBe('not committed')
  }
})

it('keeps the folder when the project is gone, even though git still reads the worktree', async () => {
  manager()
  const r = repo()
  const s = await make(r)
  writeFileSync(join(s.worktree, 'mine.txt'), 'not committed')
  // The project moved, and its worktree was pointed at the new place (git worktree repair).
  renameSync(r, `${r}-elsewhere`)
  git(`${r}-elsewhere`, 'worktree', 'repair', s.worktree)
  await m.archive(s.id, true)
  expect(readFileSync(join(home, 'set-aside', basename(s.worktree), 'mine.txt'), 'utf8')).toBe('not committed')
})

it('takes back the local branch it made for a session that could not start, never one that was there', async () => {
  manager()
  const r = repo()
  const origin = mkdtempSync(join(tmpdir(), 'adk-life-origin-'))
  git(origin, 'init', '-q', '--bare')
  git(r, 'remote', 'add', 'origin', origin)
  git(r, 'switch', '-qc', 'theirs')
  mkdirSync(join(r, '.agentdeck'))
  writeFileSync(join(r, '.agentdeck', 'x.md'), 'x')
  git(r, 'add', '-A')
  git(r, 'commit', '-qm', 'two')
  git(r, 'push', '-q', 'origin', 'theirs')
  git(r, 'switch', '-q', 'main')
  await expect(make(r, { from: 'theirs' })).rejects.toThrow('has its own ".agentdeck" in git')
  expect(git(r, 'branch', '--list', 'theirs')).toContain('theirs')
  git(r, 'branch', '-qD', 'theirs')
  await expect(make(r, { from: 'theirs' })).rejects.toThrow('has its own ".agentdeck" in git')
  expect(git(r, 'branch', '--list', 'theirs')).toBe('')
})

it('quitting is not an ending: no exit code is kept, and nothing is announced', async () => {
  manager()
  const s = await make(repo())
  const told = vi.fn()
  m.on('attention', told)
  m.dispose()
  procs.at(-1)!.end(1)
  expect(s.status).toBe('exited')
  expect(s.exitCode).toBeUndefined()
  expect(told).not.toHaveBeenCalled()
})

it('shows nothing more from a process once it is being replaced', async () => {
  manager()
  const s = await make(repo())
  const seen: string[] = []
  m.on('data', (_id: string, d: string) => seen.push(d))
  const old = procs.at(-1)!
  const restarted = m.restart(s.id)
  old.say('goodbye from the old one')
  await restarted
  expect(seen[0]).toBe('\x1bc')
  expect(seen).not.toContain('goodbye from the old one')
})

it('keeps what a terminal printed when it was never opened, after the agent exits or is stopped', async () => {
  manager()
  const s = await make(repo())
  procs.at(-1)!.say('all the work\r\n')
  procs.at(-1)!.end(2)
  expect(m.backlog(s.id)).toContain('all the work')
  expect(m.backlog(s.id)).toContain('[process exited with code 2]')
  await m.pause(s.id)
  expect(m.backlog(s.id)).toContain('all the work')
  expect(m.backlog(s.id)).toContain('[stopped')
  await m.restart(s.id)
  procs.at(-1)!.say('second run\r\n')
  expect(m.backlog(s.id)).not.toContain('all the work')
  await m.pause(s.id)
  expect(m.backlog(s.id)).toContain('second run')
})

it('does not wait for the context of a server that left its last request unanswered', async () => {
  manager()
  m.initial = { sync: () => new Promise<void>(() => {}), deliver: () => false } as unknown as NonNullable<typeof m.initial>
  const team = (m as unknown as { teams: InstanceType<typeof Teams> }).teams.get('personal')
  Object.defineProperty(team.backend, 'silent', { value: true })
  expect((await make(repo())).status).toBe('running')
})
