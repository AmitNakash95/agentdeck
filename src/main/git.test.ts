import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  addExistingWorktree,
  addWorktree,
  baseRef,
  BRANCH_NAME,
  changeStats,
  commitAll,
  currentBranch,
  diffSinceBase,
  excludeInRepo,
  git,
  listBranches,
  localKey,
  normalizeRemote,
  removeWorktree,
  repoKey,
  repoRoot
} from './git'

describe('normalizeRemote', () => {
  it.each([
    ['git@github.com:Acme/Shop.git', 'github.com/acme/shop'],
    ['https://github.com/acme/shop', 'github.com/acme/shop'],
    ['https://github.com/acme/shop.git/', 'github.com/acme/shop'],
    ['ssh://git@github.com:22/acme/shop.git', 'github.com/acme/shop'],
    ['https://user:secret@gitlab.example.com/group/sub/app.git', 'gitlab.example.com/group/sub/app']
  ])('%s -> %s', (url, key) => expect(normalizeRemote(url)).toBe(key))

  it('never keeps credentials from the URL', () => {
    expect(normalizeRemote('https://x-access-token:ghp_abc@github.com/a/b')).not.toContain('ghp_abc')
  })
})

describe('localKey', () => {
  it('uses the folder name on macOS and Linux', () => expect(localKey('/home/me/Code/MyApp')).toBe('local/myapp'))
  // Regression: the key used to be built by splitting on '/' only, so Windows paths became one long key.
  it('uses the folder name on Windows', () => expect(localKey('C:\\Users\\me\\Code\\MyApp')).toBe('local/myapp'))
  it('ignores a trailing separator', () => expect(localKey('/srv/app/')).toBe('local/app'))
})

describe('with a real repository', () => {
  const repo = mkdtempSync(join(tmpdir(), 'agentdeck-git-'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo }).toString()
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  git('add', '.')
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init')

  it('keys a repo by its origin when there is one', async () => {
    git('remote', 'add', 'origin', 'git@github.com:Acme/Shop.git')
    expect(await repoKey(repo)).toBe('github.com/acme/shop')
  })

  it('shows edits and new files since the base branch', async () => {
    writeFileSync(join(repo, 'a.txt'), 'two\n')
    writeFileSync(join(repo, 'new.txt'), 'fresh\n')
    const d = await diffSinceBase(repo, 'main')
    expect(d.patch).toContain('+two')
    expect(d.patch).toContain('new.txt')
  })
})

describe('changeStats', () => {
  it('counts commits, files and lines since the branch point, including uncommitted and new files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'adk-stats-'))
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir })
    git('init', '-q', '-b', 'main')
    writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n')
    git('add', '.')
    git('commit', '-qm', 'base')
    git('checkout', '-qb', 'work')
    writeFileSync(join(dir, 'a.txt'), 'one\nTWO\nthree\n')
    git('commit', '-qam', 'edit')
    writeFileSync(join(dir, 'new.txt'), 'x\n')
    const st = await changeStats(dir, 'main')
    expect(st).toMatchObject({ commits: 1, files: 2, added: 3, removed: 1, uncommitted: true })
  })
})

// Every test runs several git commands; starting git is slow on Windows runners.
describe('branches and worktrees', { timeout: 30_000 }, () => {
  /** A repo with one commit on main, pushed to a local bare origin. */
  function setup() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'adk-wt-')))
    const origin = join(root, 'origin.git')
    const repo = join(root, 'repo')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
    execFileSync('git', ['init', '-q', '-b', 'main', repo])
    const g = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe' }).toString()
    for (const [k, v] of [['user.name', 'T'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']]) g('config', k, v)
    writeFileSync(join(repo, 'a.txt'), 'a\n')
    g('add', '.')
    g('commit', '-qm', 'base')
    g('remote', 'add', 'origin', origin)
    g('push', '-q', 'origin', 'main')
    return { root, origin, repo, g }
  }

  it('reads the root, the current branch and the local branches', async () => {
    const { repo, g } = setup()
    mkdirSync(join(repo, 'src'))
    // Git answers with the long path and forward slashes on Windows; compare the real paths.
    const real = (p: string) => normalize(realpathSync.native(p))
    expect(real(await repoRoot(join(repo, 'src')))).toBe(real(repo))
    expect(await currentBranch(repo)).toBe('main')
    g('branch', 'feature/x')
    expect(await listBranches(repo)).toEqual(['feature/x', 'main'])
    await expect(repoRoot(tmpdir())).rejects.toThrow()
  })

  it('adds a worktree on a new branch, commits everything in it, and removes it with its branch', async () => {
    const { root, repo } = setup()
    const wt = join(root, 'wt1')
    await addWorktree(repo, wt, 'agent/one', 'main')
    expect(await currentBranch(wt)).toBe('agent/one')
    writeFileSync(join(wt, 'b.txt'), 'b\n')
    expect(await commitAll(wt, 'add b')).toMatch(/^[0-9a-f]+ add b$/)
    expect((await git(wt, ['status', '--porcelain'])).trim()).toBe('')
    await removeWorktree(repo, wt, 'agent/one', true)
    expect(existsSync(wt)).toBe(false)
    expect(await listBranches(repo)).toEqual(['main'])
  })

  it('keeps the branch when asked', async () => {
    const { root, repo } = setup()
    const wt = join(root, 'wt2')
    await addWorktree(repo, wt, 'agent/two', 'main')
    await removeWorktree(repo, wt, 'agent/two', false)
    expect(existsSync(wt)).toBe(false)
    expect(await listBranches(repo)).toContain('agent/two')
  })

  it('opens an existing branch: the local one, or origin\'s tracked; says plainly when it is missing or in use', async () => {
    const { root, repo, origin, g } = setup()
    g('branch', 'local-only')
    await addExistingWorktree(repo, join(root, 'l'), 'local-only')
    expect(await currentBranch(join(root, 'l'))).toBe('local-only')
    await expect(addExistingWorktree(repo, join(root, 'l2'), 'local-only')).rejects.toThrow(/local-only is checked out in .*l\. Switch that folder/)

    // A branch only on origin.
    const other = join(root, 'other')
    execFileSync('git', ['clone', '-q', origin, other])
    const o = (...a: string[]) => execFileSync('git', ['-C', other, '-c', 'user.name=T', '-c', 'user.email=t@e', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' })
    o('checkout', '-qb', 'remote-only')
    o('commit', '-q', '--allow-empty', '-m', 'r')
    o('push', '-q', 'origin', 'remote-only')
    await addExistingWorktree(repo, join(root, 'r'), 'remote-only')
    expect((await git(join(root, 'r'), ['rev-parse', '--abbrev-ref', '@{u}'])).trim()).toBe('origin/remote-only')
    await expect(addExistingWorktree(repo, join(root, 'n'), 'nowhere')).rejects.toThrow('No branch nowhere here or on origin.')
  })

  it('compares against the local base, else origin\'s, else the name as given', async () => {
    const { repo, g } = setup()
    expect(await baseRef(repo, 'main')).toBe('main')
    g('push', '-q', 'origin', 'main:release')
    expect(await baseRef(repo, 'release')).toBe('origin/release')
    expect(await baseRef(repo, 'missing')).toBe('missing')
  })

  it('adds a pattern to the shared exclude file once, on its own line', async () => {
    const { root, repo, g } = setup()
    const wt = join(root, 'wt3')
    g('worktree', 'add', '-q', '-b', 'w', wt)
    const file = join(repo, '.git', 'info', 'exclude')
    writeFileSync(file, '# mine')
    await excludeInRepo(wt, '/.claude/skills/a')
    await excludeInRepo(repo, '/.claude/skills/a')
    await excludeInRepo(repo, '/.claude/skills/b')
    expect(readFileSync(file, 'utf8')).toBe('# mine\n/.claude/skills/a\n/.claude/skills/b\n')
  })

  it('keys a repo without origin by its folder', async () => {
    const { repo, g } = setup()
    g('remote', 'remove', 'origin')
    expect(await repoKey(repo)).toBe('local/repo')
  })
})

describe('branch names', () => {
  it.each(['main', 'agent/fix-1', 'release/1.2', 'feature_x'])('accepts %s', (b) => expect(BRANCH_NAME.test(b)).toBe(true))
  it.each(['-rf', 'a..b', 'a//b', 'x@{1}', 'ends/', 'ends.', 'has space', ''])('refuses %s', (b) => expect(BRANCH_NAME.test(b)).toBe(false))
})
