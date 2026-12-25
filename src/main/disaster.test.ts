import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { archived, keepWork, lostSessions, restoreArchived } from './recovery'
import { damaged, readSaved, writeWhole } from './safe-write'

const temp = () => mkdtempSync(join(tmpdir(), 'adk-dr-'))
const sh = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString()

/** A project with one session worktree, laid out as AgentDeck does it. */
function setup() {
  const home = temp()
  const repo = join(temp(), 'app')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) sh(repo, 'config', k, v)
  writeFileSync(join(repo, '.gitignore'), '.env\n')
  writeFileSync(join(repo, 'a.txt'), 'start\n')
  sh(repo, 'add', '-A')
  sh(repo, 'commit', '-qm', 'start')
  const worktree = join(home, 'worktrees', 'app', 'fix-login-0a1b2c3d')
  sh(repo, 'worktree', 'add', '-q', '-b', 'agent/fix-login-0a1b2c3d', worktree)
  const session = { id: '0a1b2c3d', repo, worktree, branch: 'agent/fix-login-0a1b2c3d', title: 'Fix login' }
  return { home, repo, worktree, session }
}

describe('disaster: a saved file is damaged', () => {
  it.each([['cut off part-way', '{"sessions": [{"id"'], ['emptied by a power cut', ''], ['overwritten with rubbish', '\u0000\u0000']])('%s: the last good copy takes its place', (_what, bad) => {
    const file = join(temp(), 'state.json')
    writeWhole(file, '{"v": 1}')
    writeWhole(file, '{"v": 2}')
    writeFileSync(file, bad)
    damaged.length = 0
    expect(readSaved(file, { v: 0 })).toEqual({ v: 1 })
    expect(readFileSync(file, 'utf8')).toBe('{"v": 1}')
    expect(damaged).toMatchObject([{ file, restored: true }])
    expect(readFileSync(damaged[0].kept, 'utf8')).toBe(bad)
  })

  it('does not replace a good copy with a damaged one', () => {
    const file = join(temp(), 'state.json')
    writeWhole(file, '{"v": 1}')
    writeWhole(file, '{"v": 2}')
    writeFileSync(file, 'broken')
    writeWhole(file, '{"v": 3}')
    expect(readFileSync(`${file}.bak`, 'utf8')).toBe('{"v": 1}')
  })

  it('says so when there is no earlier copy', () => {
    const file = join(temp(), 'state.json')
    writeFileSync(file, '{')
    damaged.length = 0
    expect(readSaved(file, [])).toEqual([])
    expect(damaged).toMatchObject([{ restored: false }])
  })
})

describe('disaster: work removed by Archive', () => {
  it('comes back: edited, new and committed files, without ignored secrets', async () => {
    const { home, repo, worktree, session } = setup()
    writeFileSync(join(worktree, 'committed.txt'), 'c\n')
    sh(worktree, 'add', '-A')
    sh(worktree, 'commit', '-qm', 'work')
    writeFileSync(join(worktree, 'a.txt'), 'edited\n')
    writeFileSync(join(worktree, 'new.txt'), 'n\n')
    writeFileSync(join(worktree, '.env'), 'TOKEN=x\n')
    const before = sh(worktree, 'status', '--porcelain')
    await keepWork(home, session, 1)
    // The worktree and its index are untouched by taking the copy.
    expect(sh(worktree, 'status', '--porcelain')).toBe(before)
    sh(repo, 'worktree', 'remove', '--force', worktree)
    sh(repo, 'branch', '-D', session.branch)
    const branch = await restoreArchived(home, session.id)
    expect(branch).toBe('recovered/fix-login-0a1b2c3d')
    const file = (name: string) => sh(repo, 'show', `${branch}:${name}`)
    expect([file('a.txt'), file('new.txt'), file('committed.txt')]).toEqual(['edited\n', 'n\n', 'c\n'])
    expect(() => file('.env')).toThrow()
    // Restoring twice is harmless.
    expect(await restoreArchived(home, session.id)).toBe(branch)
  })

  it('keeps nothing when there is nothing to lose', async () => {
    const { home, session } = setup()
    expect(await keepWork(home, session, 0)).toBeNull()
    expect(archived(home)).toEqual([])
  })

  it('still lets a session be archived when its project is gone', async () => {
    const { home, repo, worktree, session } = setup()
    writeFileSync(join(worktree, 'new.txt'), 'n\n')
    rmSync(repo, { recursive: true, force: true })
    expect(await keepWork(home, session, 1)).toBeNull()
  })

  it('does not write over a branch of the same name', async () => {
    const { home, repo, worktree, session } = setup()
    writeFileSync(join(worktree, 'new.txt'), 'n\n')
    await keepWork(home, session, 0)
    sh(repo, 'branch', 'recovered/fix-login-0a1b2c3d')
    await expect(restoreArchived(home, session.id)).rejects.toThrow('already exists')
  })
})

describe('disaster: the session list is lost', () => {
  it('finds the worktrees that hold work, with their branch and project', async () => {
    const { home, repo, worktree, session } = setup()
    const found = await lostSessions(join(home, 'worktrees'), [])
    expect(found).toMatchObject([{ id: '0a1b2c3d', title: 'fix login', branch: session.branch }])
    expect(sh(found[0].repo, 'rev-parse', 'main')).toBe(sh(repo, 'rev-parse', 'main'))
    expect(await lostSessions(join(home, 'worktrees'), [worktree])).toEqual([])
  })

  it('skips folders whose project is gone, and ones that are not worktrees', async () => {
    const { home, repo } = setup()
    mkdirSync(join(home, 'worktrees', 'app', 'stray'), { recursive: true })
    rmSync(repo, { recursive: true, force: true })
    expect(await lostSessions(join(home, 'worktrees'), [])).toEqual([])
    expect(existsSync(join(home, 'worktrees', 'app', 'stray'))).toBe(true)
    expect(readdirSync(join(home, 'worktrees', 'app')).length).toBe(2)
  })
})
