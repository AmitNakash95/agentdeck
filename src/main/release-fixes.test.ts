import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkEnvironment } from './environment'
import { addWorktree, commitAll, diffSinceBase } from './git'
import { logError } from './log'
import { loadWindowState, saveWindowState } from './window-state'
import { copyIncluded } from './worktree-files'

const temp = () => mkdtempSync(join(tmpdir(), 'agentdeck-fix-'))
function repo() {
  const dir = temp()
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir })
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 't@example.com')
  git('config', 'user.name', 't')
  git('config', 'commit.gpgsign', 'false')
  const write = (f: string, text = f) => writeFileSync(join(dir, f), text)
  write('.gitignore', '.env*\nbuild.log\n')
  write('a.txt')
  write('old.txt', 'one\ntwo\nthree\n')
  git('add', '-A')
  git('commit', '-qm', 'init')
  return { dir, git, write }
}

describe('new worktrees', () => {
  it('gets the ignored files .worktreeinclude lists, and nothing else', async () => {
    const { dir, write } = repo()
    write('.env', 'SECRET=1')
    write('build.log')
    write('notes.txt') // listed below but not ignored by git
    write('.worktreeinclude', '.env*\nnotes.txt\na.txt\n')
    const wt = join(temp(), 'wt')
    await addWorktree(dir, wt, 'agent/x', 'main')
    expect(await copyIncluded(dir, wt)).toEqual(['.env'])
    expect(readFileSync(join(wt, '.env'), 'utf8')).toBe('SECRET=1')
    expect(existsSync(join(wt, 'notes.txt'))).toBe(false)
    expect(await copyIncluded(dir, wt)).toEqual([])
  })
})

describe('committing chosen files', () => {
  it('commits only those, a rename with both its paths, and lists what is left', async () => {
    const { dir, git, write } = repo()
    git('switch', '-qc', 'work')
    git('mv', 'old.txt', 'new name.txt')
    write('a.txt', 'changed')
    write('b.txt')
    const before = await diffSinceBase(dir, 'main')
    expect(before.files.map((f) => [f.path, f.status, f.uncommitted])).toEqual([['a.txt', 'M', true], ['b.txt', 'A', true], ['new name.txt', 'R', true]])
    const renamed = before.files[2]
    await commitAll(dir, 'two of three', ['b.txt', renamed.from!, renamed.path])
    const after = await diffSinceBase(dir, 'main')
    expect(after.files.filter((f) => f.uncommitted).map((f) => f.path)).toEqual(['a.txt'])
    await expect(commitAll(dir, 'none', [])).rejects.toThrow('at least one file')
  })
})

describe('window state, log and environment', () => {
  const screen = [{ x: 0, y: 0, width: 1920, height: 1080 }]
  it('forgets a place that is on no display', () => {
    const file = join(temp(), 'window.json')
    expect(loadWindowState(file, screen)).toEqual({})
    saveWindowState(file, { bounds: { x: 50, y: 50, width: 1200, height: 800 }, maximized: false })
    expect(loadWindowState(file, screen).bounds?.width).toBe(1200)
    saveWindowState(file, { bounds: { x: 5000, y: 50, width: 1200, height: 800 }, maximized: true })
    expect(loadWindowState(file, screen)).toEqual({ maximized: true })
  })

  it('logs errors with secrets blanked', () => {
    const dir = temp()
    logError(dir, 'main', new Error('request failed: Bearer abcdefghijklmnop'))
    const text = readFileSync(join(dir, 'agentdeck.log'), 'utf8')
    expect(text).toContain('request failed: Bearer …')
    expect(text).not.toContain('abcdefgh')
  })

  it('says what is missing and how to fix it', async () => {
    const all = await checkEnvironment(async (c) => (c === 'git' ? '/usr/bin/git' : null), async () => false, async () => null)
    expect(all.find((c) => c.id === 'git')).toMatchObject({ ok: true, required: true })
    expect(all.filter((c) => !c.ok).every((c) => c.fix)).toBe(true)
  })
})
