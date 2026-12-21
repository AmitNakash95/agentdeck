import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BranchState, Session } from '../shared/types'
import { findPr, sessionContext, upstreamOf } from './branch'
import { githubPublic, gitBackup } from './gitbackup'
import { WRAP_UP, stopAgent, type AgentIo } from './handoff'
import { prNote, toolNote } from './notify'
import { linkDir, unlinkDir } from './platform'
import type { SessionStatus } from '../shared/types'

const tmp = () => mkdtempSync(join(tmpdir(), 'adk-gaps-'))

// The fake `gh` is a shell script, which Windows cannot run as a program.
describe.skipIf(process.platform === 'win32')('findPr (the GitHub CLI)', () => {
  const fakeGh = (script: string) => {
    const f = join(tmp(), 'gh')
    writeFileSync(f, `#!/bin/sh\n${script}\n`)
    chmodSync(f, 0o755)
    return f
  }
  const pr = JSON.stringify({ number: 7, title: 'Fix', url: 'https://github.com/a/b/pull/7', state: 'OPEN', isDraft: false, baseRefName: 'main', headRefName: 'x', mergeable: 'CONFLICTING', reviewDecision: 'APPROVED', statusCheckRollup: [] })

  it('reads a pull request', async () => {
    const info = await findPr(tmp(), fakeGh(`echo '${pr}'`), 7)
    expect(info).toMatchObject({ number: 7, state: 'open', conflicts: true })
  })

  it('answers null when the branch has no pull request', async () => {
    expect(await findPr(tmp(), fakeGh('echo "no pull requests found for branch x" >&2; exit 1'), 'x')).toBeNull()
  })

  it('throws gh’s own first line when it fails for another reason', async () => {
    await expect(findPr(tmp(), fakeGh('echo "HTTP 401: bad credentials" >&2; echo more >&2; exit 1'), 'x')).rejects.toThrow('HTTP 401: bad credentials')
    await expect(findPr(tmp(), join(tmp(), 'no-such-gh'), 'x')).rejects.toThrow()
  })
})

describe('upstreamOf', () => {
  it('is null for a branch that was never pushed', async () => {
    const d = tmp()
    execFileSync('git', ['init', '-q', '-b', 'main', d])
    expect(await upstreamOf(d)).toBeNull()
  })
})

describe('sessionContext for every pull request state', () => {
  const s = { branch: 'agent/x', baseBranch: 'main', title: 'T', ticket: { identifier: 'ENG-1', title: 'Do it', url: 'https://linear.app/x' } } as never
  const st = (pr: object | undefined, upstream?: { ahead: number; behind: number }) => ({ upstream, pr } as unknown as BranchState)
  const base = { number: 4, title: 'T', url: 'u', base: 'main', checks: 'pass', review: 'none', conflicts: false }
  it('mentions the ticket and whether the branch was pushed', () => {
    expect(sessionContext(s, st(undefined))).toContain('Ticket: ENG-1')
    expect(sessionContext(s, st(undefined))).toContain('Not pushed to origin yet')
    expect(sessionContext(s, st(undefined, { ahead: 2, behind: 1 }))).toContain('2 local commit(s) not pushed, 1 on origin not pulled')
  })
  it.each([
    ['open', /Push new commits to this branch/],
    ['draft', /Push new commits to this branch/],
    ['merged', /It is merged: do not push more work/],
    ['closed', /closed without merging/]
  ])('tells the agent what to do when the pull request is %s', (state, text) => {
    expect(sessionContext(s, st({ ...base, state }))).toMatch(text)
  })
})

describe('githubPublic', () => {
  const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
  it('is false for a private repository or one it cannot see (404), true for a public one', async () => {
    expect(await githubPublic('git@github.com:a/b.git', answer(404, {}))).toBe(false)
    expect(await githubPublic('https://github.com/a/b', answer(200, { private: true }))).toBe(false)
    expect(await githubPublic('https://github.com/a/b', answer(200, { private: false }))).toBe(true)
  })
  it('does not know when GitHub is rate limiting or unreachable, or the remote is not GitHub', async () => {
    expect(await githubPublic('https://github.com/a/b', answer(403, {}))).toBeNull()
    expect(await githubPublic('https://github.com/a/b', (async () => { throw new Error('offline') }) as unknown as typeof fetch)).toBeNull()
    expect(await githubPublic('https://gitlab.com/a/b', answer(200, {}))).toBeNull()
  })
})

describe('gitBackup', () => {
  const repo = () => {
    const d = tmp()
    execFileSync('git', ['init', '-q', '-b', 'main', d])
    return d
  }
  const noIdentity = () => {
    // A machine where git has no name or email: AgentDeck's own identity is used for the commit.
    vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null')
    vi.stubEnv('GIT_CONFIG_SYSTEM', '/dev/null')
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    vi.stubEnv('HOME', tmp())
  }
  afterEach(() => vi.unstubAllEnvs())

  it('commits with its own identity when git has none, and says there is no origin', async () => {
    noIdentity()
    const d = repo()
    const r = await gitBackup(d, '# backup\n', 'Back up lessons')
    expect(r).toMatchObject({ committed: true, pushed: false })
    expect(r.note).toMatch(/no origin/)
    expect(execFileSync('git', ['log', '-1', '--format=%an'], { cwd: d }).toString().trim()).toBe('AgentDeck')
  })

  it('does not push to a public GitHub repository', async () => {
    noIdentity()
    const d = repo()
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/a/b.git'], { cwd: d })
    const pub = (async () => new Response(JSON.stringify({ private: false }), { status: 200 })) as unknown as typeof fetch
    expect((await gitBackup(d, '# x\n', 'm', pub)).note).toMatch(/public/)
  })

  it('says why a push failed instead of throwing', async () => {
    noIdentity()
    const d = repo()
    execFileSync('git', ['remote', 'add', 'origin', join(tmp(), 'missing.git')], { cwd: d })
    const r = await gitBackup(d, '# x\n', 'm')
    expect(r).toMatchObject({ committed: true, pushed: false })
    expect(r.note).toMatch(/Committed, not pushed/)
  })

  it('does not commit twice for the same text', async () => {
    noIdentity()
    const d = repo()
    await gitBackup(d, '# same\n', 'm')
    expect((await gitBackup(d, '# same\n', 'm')).note).toMatch(/Nothing changed/)
  })
})

describe('notify', () => {
  it('folds tool ideas into one note', () => {
    expect(toolNote([])).toBeNull()
    expect(toolNote([{ title: 'Run `make` for me', repoName: 'shop' }])).toMatchObject({ title: 'Tool idea for shop', body: 'Run make for me' })
    expect(toolNote([{ title: 'a', repoName: 'x' }, { title: 'b', repoName: 'y' }])!.title).toBe('2 tool ideas from your agents\' work')
  })

  const s = { id: 'sid', title: 'Fix login' } as Session
  const bs = (pr: object): BranchState => ({ pr: { number: 3, title: 'A title', base: 'main', state: 'open', checks: 'pass', review: 'none', conflicts: false, ...pr } }) as unknown as BranchState
  it('says what changed on a pull request, once', () => {
    const was = bs({})
    expect(prNote(s, undefined, bs({}))).toBeNull() // the first read is a baseline
    expect(prNote(s, was, { } as BranchState)).toBeNull()
    expect(prNote(s, was, bs({ state: 'merged' }))!.title).toBe('#3 merged')
    expect(prNote(s, was, bs({ checks: 'fail' }))!.title).toBe('Checks failed on #3')
    expect(prNote(s, was, bs({ conflicts: true }))!.title).toBe('#3 has conflicts')
    expect(prNote(s, was, bs({ review: 'changes' }))!.title).toBe('Changes requested on #3')
    expect(prNote(s, was, bs({ review: 'approved' }))!.title).toBe('#3 approved')
    expect(prNote(s, bs({ review: 'approved' }), bs({ review: 'approved' }))).toBeNull()
  })
})

describe('platform links', () => {
  it('links a folder and removes only the link', () => {
    const d = tmp()
    mkdirSync(join(d, 'real'))
    writeFileSync(join(d, 'real', 'f'), 'x')
    linkDir(join(d, 'real'), join(d, 'link'))
    unlinkDir(join(d, 'link'))
    unlinkDir(join(d, 'link')) // already gone
    unlinkDir(join(d, 'real')) // a real folder is left alone
    expect(execFileSync('ls', [join(d, 'real')]).toString().trim()).toBe('f')
    symlinkSync(join(d, 'real'), join(d, 'l2'))
    unlinkDir(join(d, 'l2'))
  })
})

describe('platform on Windows', () => {
  it('uses PowerShell and a call operator', async () => {
    const real = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32' })
    try {
      vi.resetModules()
      const p = await import('./platform')
      expect(p.userShell()).toBe('powershell.exe')
      expect(p.shellArgs()).toEqual(['-NoLogo'])
      expect(p.shellArgs('dir')).toEqual(['-NoLogo', '-Command', 'dir'])
      expect(p.invoke('C:\\Program Files\\x.exe')).toMatch(/^& /)
    } finally {
      Object.defineProperty(process, 'platform', { value: real })
      vi.resetModules()
    }
  })
})

describe('stopAgent: the settle loop', () => {
  it('waits until the wrap-up reply has gone quiet before it asks the agent to exit', async () => {
    let status: SessionStatus = 'waiting'
    let live = true
    let screen = '> '
    let typed = ''
    const sent: string[] = []
    const io: AgentIo = {
      status: () => status,
      live: () => live,
      screen: () => screen,
      write: (d) => {
        sent.push(d)
        if (d === '\r') {
          if (typed === WRAP_UP) {
            status = 'running'
            // The reply arrives in pieces, with the agent still working between them.
            for (const [ms, text] of [[10, 'Done: a. '.repeat(8)], [60, 'In progress: b. '.repeat(4)], [110, 'Next: c.\n']] as const) setTimeout(() => (screen += text), ms)
            setTimeout(() => (status = 'waiting'), 130)
          } else if (typed === '/exit') setTimeout(() => (live = false), 10)
          typed = ''
        } else {
          typed += d
          screen += d // a terminal echoes what is typed
        }
      },
      kill: async () => { live = false }
    }
    expect(await stopAgent('claude', io, { times: { finish: 300, wrapUp: 1500, exit: 300, settle: 40, poll: 5 } })).toBe('exited')
    expect(screen).toContain('Next: c.')
    expect(sent.indexOf('/exit')).toBeGreaterThan(-1)
  })

  it('does not wait for a running agent that is already gone', async () => {
    const io: AgentIo = { status: () => 'running', live: () => false, screen: () => '', write: () => {}, kill: async () => {} }
    expect(await stopAgent('claude', io)).toBe('not-running')
  })

  it('reports exited when the agent ends while we wait for it to finish its step', async () => {
    let live = true
    const io: AgentIo = { status: () => 'running', live: () => live, screen: () => '', write: () => {}, kill: async () => {} }
    setTimeout(() => (live = false), 30)
    expect(await stopAgent('claude', io, { times: { finish: 400, poll: 5 } })).toBe('exited')
  })
})
