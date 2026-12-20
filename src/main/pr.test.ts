import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compareUrl, githubRepoUrl, openPr, prBody } from './pr'
import type { Session } from '../shared/types'

const sh = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString()

describe('pull requests', () => {
  it('knows GitHub remotes, SSH or HTTPS, and builds the compare link', () => {
    expect(githubRepoUrl('git@github.com:acme/shop.git')).toBe('https://github.com/acme/shop')
    expect(githubRepoUrl('https://github.com/acme/shop')).toBe('https://github.com/acme/shop')
    expect(githubRepoUrl('git@gitlab.com:acme/shop.git')).toBeNull()
    expect(compareUrl('https://github.com/acme/shop', 'main', 'agent/fix-1')).toBe('https://github.com/acme/shop/compare/main...agent/fix-1?expand=1')
  })

  it('puts the Linear ticket and the commits in the body', () => {
    const s = { title: 'Fix', ticket: { identifier: 'ENG-1', title: 'Fix it', url: 'https://linear.app/x/issue/ENG-1' } } as Session
    expect(prBody(s, ['one', 'two'])).toBe('Linear: [ENG-1](https://linear.app/x/issue/ENG-1) Fix it\n\nCommits:\n- one\n- two')
  })

  it('pushes the branch, and without gh falls back to the compare page; uncommitted work stops it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pr-'))
    const origin = join(root, 'origin.git')
    const work = join(root, 'work')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
    execFileSync('git', ['init', '-q', '-b', 'main', work])
    for (const [k, v] of [['user.name', 'T'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']]) sh(work, 'config', k, v)
    writeFileSync(join(work, 'a.txt'), 'a')
    sh(work, 'add', '.')
    sh(work, 'commit', '-qm', 'base')
    sh(work, 'remote', 'add', 'origin', origin)
    sh(work, 'push', '-q', 'origin', 'main')
    sh(work, 'checkout', '-qb', 'agent/fix-1')
    const s = { title: 'Fix', worktree: work, branch: 'agent/fix-1', baseBranch: 'main' } as Session

    await expect(openPr(s, null)).rejects.toThrow(/No commits/)
    writeFileSync(join(work, 'b.txt'), 'b')
    await expect(openPr(s, null)).rejects.toThrow(/Commit the changes first/)
    sh(work, 'add', '.')
    sh(work, 'commit', '-qm', 'add b')
    // A local origin is not GitHub: pushed, then told to finish on the host.
    await expect(openPr(s, null)).rejects.toThrow(/Pushed agent\/fix-1/)
    expect(sh(origin, 'log', '--format=%s', 'agent/fix-1').trim()).toBe('add b\nbase')
  })
})
