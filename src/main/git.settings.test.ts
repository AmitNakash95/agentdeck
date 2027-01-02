import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { commitAll, diffSinceBase, startBranches } from './git'

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'adk-settings-'))
  const g = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { stdio: 'pipe' }).toString()
  g('init', '-q', '-b', 'main')
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']]) g('config', k, v)
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  g('add', '-A')
  g('commit', '-qm', 'base')
  return { dir, g }
}

describe('your git settings', { timeout: 30_000 }, () => {
  it.each([
    ['diff.mnemonicprefix', 'true'],
    ['diff.noprefix', 'true'],
    ['diff.srcPrefix', 'x/'],
    ['color.ui', 'always'],
    ['diff.external', 'echo']
  ])('do not change the patch: %s', async (key, value) => {
    const { dir, g } = repo()
    g('config', key, value)
    writeFileSync(join(dir, 'a.txt'), 'two\n')
    writeFileSync(join(dir, 'new.txt'), 'new\n')
    const d = await diffSinceBase(dir, 'main')
    expect(d.patch).toContain('diff --git a/a.txt b/a.txt\n')
    expect(d.patch).toContain('diff --git a/new.txt b/new.txt\n')
    expect(d.patch).toContain('\n-one\n+two\n')
    expect(d.stat).not.toContain('\x1b')
  })
})

it('does not commit the conflict markers of an unfinished merge', async () => {
  const { dir, g } = repo()
  g('checkout', '-q', '-b', 'other')
  writeFileSync(join(dir, 'a.txt'), 'theirs\n')
  g('commit', '-qam', 'theirs')
  g('checkout', '-q', 'main')
  writeFileSync(join(dir, 'a.txt'), 'ours\n')
  g('commit', '-qam', 'ours')
  expect(() => g('merge', 'other')).toThrow()
  await expect(commitAll(dir, 'oops')).rejects.toThrow('Merge conflicts in a.txt.')
  await expect(commitAll(dir, 'oops', ['a.txt'])).rejects.toThrow('Merge conflicts in a.txt.')
  expect(g('diff', '--name-only', '--diff-filter=U')).toBe('a.txt\n')
  writeFileSync(join(dir, 'a.txt'), 'both\n')
  g('add', 'a.txt')
  await expect(commitAll(dir, 'merged')).resolves.toContain('merged')
})

it('tells a detached HEAD without a branch from a repository with no commits', async () => {
  const { dir, g } = repo()
  expect(await startBranches(dir)).toEqual(['main'])
  g('checkout', '-q', '--detach')
  g('branch', '-D', 'main')
  await expect(startBranches(dir)).rejects.toThrow('detached HEAD')
  const empty = mkdtempSync(join(tmpdir(), 'adk-empty-'))
  execFileSync('git', ['init', '-q', empty])
  expect(await startBranches(empty)).toEqual([])
})
