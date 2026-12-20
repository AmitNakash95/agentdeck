import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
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

describe.skipIf(process.platform === 'win32')('pull requests with the GitHub CLI', () => {
  /** A branch with commits, an origin that reads as GitHub but pushes to a local bare repo, and a stand-in gh. */
  function setup(gh: { view?: string; create?: string; createFails?: boolean }) {
    const root = mkdtempSync(join(tmpdir(), 'pr-gh-'))
    const origin = join(root, 'origin.git')
    const work = join(root, 'work')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
    execFileSync('git', ['init', '-q', '-b', 'main', work])
    for (const [k, v] of [['user.name', 'T'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']]) sh(work, 'config', k, v)
    writeFileSync(join(work, 'a.txt'), 'a')
    sh(work, 'add', '.')
    sh(work, 'commit', '-qm', 'base')
    sh(work, 'remote', 'add', 'origin', 'git@github.com:acme/shop.git')
    sh(work, 'config', 'remote.origin.pushurl', origin)
    sh(work, 'push', '-q', 'origin', 'main')
    sh(work, 'checkout', '-qb', 'agent/fix-1')
    const log = join(root, 'gh.log')
    const script = join(root, 'gh')
    writeFileSync(
      script,
      [
        '#!/bin/sh',
        `printf '%s\\n' "$*" >> '${log}'`,
        `if [ "$2" = view ]; then ${gh.view ? `echo '${gh.view}'` : 'exit 1'}; fi`,
        `if [ "$2" = create ]; then ${gh.createFails ? 'echo "not logged in" >&2; exit 1' : `echo 'Creating...'; echo '${gh.create ?? ''}'`}; fi`
      ].join('\n')
    )
    chmodSync(script, 0o755)
    const s = { title: 'Fix the cart', worktree: work, branch: 'agent/fix-1', baseBranch: 'main' } as Session
    return { s, work, origin, script, log: () => readFileSync(log, 'utf8') }
  }

  it('creates the PR with gh: one commit gives the title, and the branch is pushed first', async () => {
    const { s, work, origin, script, log } = setup({ create: 'https://github.com/acme/shop/pull/7' })
    writeFileSync(join(work, 'b.txt'), 'b')
    sh(work, 'add', '.')
    sh(work, 'commit', '-qm', 'Round totals')
    expect(await openPr(s, script)).toEqual({ url: 'https://github.com/acme/shop/pull/7', how: 'created' })
    expect(sh(origin, 'log', '--format=%s', 'agent/fix-1').trim()).toBe('Round totals\nbase')
    expect(log()).toBe('pr view agent/fix-1 --json url --jq .url\npr create --base main --head agent/fix-1 --title Round totals --body Commits:\n- Round totals\n')
  })

  it('uses the session title for several commits, oldest first in the body', async () => {
    const { s, work, script, log } = setup({ create: 'https://github.com/acme/shop/pull/8' })
    for (const m of ['first', 'second']) {
      writeFileSync(join(work, `${m}.txt`), m)
      sh(work, 'add', '.')
      sh(work, 'commit', '-qm', m)
    }
    expect((await openPr(s, script)).how).toBe('created')
    expect(log()).toContain('--title Fix the cart --body Commits:\n- first\n- second')
  })

  it('returns the PR that already exists', async () => {
    const { s, work, script, log } = setup({ view: 'https://github.com/acme/shop/pull/3' })
    sh(work, 'commit', '-q', '--allow-empty', '-m', 'x')
    expect(await openPr(s, script)).toEqual({ url: 'https://github.com/acme/shop/pull/3', how: 'exists' })
    expect(log()).not.toContain('pr create')
  })

  it('falls back to the compare page when gh cannot create it', async () => {
    const { s, work, script } = setup({ createFails: true })
    sh(work, 'commit', '-q', '--allow-empty', '-m', 'x')
    expect(await openPr(s, script)).toEqual({ url: 'https://github.com/acme/shop/compare/main...agent/fix-1?expand=1', how: 'compare' })
    const odd = setup({ create: 'not a url' })
    sh(odd.work, 'commit', '-q', '--allow-empty', '-m', 'x')
    expect((await openPr(odd.s, odd.script)).how).toBe('compare')
  })

  it('needs an origin to push to', async () => {
    const { s, work } = setup({})
    sh(work, 'commit', '-q', '--allow-empty', '-m', 'x')
    sh(work, 'remote', 'remove', 'origin')
    await expect(openPr(s, null)).rejects.toThrow(/no origin remote/)
  })

  it('puts just the title in the body when there is no ticket and no commit', () => {
    expect(prBody({ title: 'Only title' } as Session, [])).toBe('Only title')
    const many = Array.from({ length: 35 }, (_, i) => `c${i}`)
    expect(prBody({ title: 'T' } as Session, many).split('\n')).toHaveLength(31)
    expect(compareUrl('https://github.com/a/b', 'main', 'agent/fix #1')).toBe('https://github.com/a/b/compare/main...agent/fix%20%231?expand=1')
  })
})
