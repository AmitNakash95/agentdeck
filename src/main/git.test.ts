import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { changeStats, diffSinceBase, localKey, normalizeRemote, repoKey } from './git'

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
