import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { BranchState, PrInfo, Session } from '../shared/types'
import { checksOf, nextStep, prNumber, sessionContext, toPrInfo, upstreamOf } from './branch'
import { addExistingWorktree, baseRef } from './git'
import { prNote } from './notify'

const pr = (over: Partial<PrInfo> = {}): PrInfo => ({
  number: 12,
  url: 'https://github.com/acme/app/pull/12',
  title: 'Fix cart totals',
  state: 'open',
  head: 'agent/fix',
  base: 'main',
  checks: 'pass',
  review: null,
  conflicts: false,
  ...over
})
const state = (over: Partial<BranchState> = {}): BranchState => ({ upstream: { ahead: 0, behind: 0 }, pr: null, next: null, checkedAt: 0, ...over })
const s = { branch: 'agent/fix', baseBranch: 'main', title: 'Fix cart totals' } as Session

describe('branch and pull request state', () => {
  it('reads pull request references', () => {
    expect(prNumber('#12')).toBe(12)
    expect(prNumber('12')).toBe(12)
    expect(prNumber('https://github.com/acme/app/pull/34/files')).toBe(34)
    expect(prNumber('feature/12')).toBeNull()
    expect(prNumber('https://evil.example/acme/app/pull/1')).toBeNull()
  })

  it('sums up checks: any failure fails, anything unfinished is pending', () => {
    expect(checksOf([])).toBe('none')
    expect(checksOf([{ conclusion: 'SUCCESS' }, { conclusion: 'SKIPPED' }])).toBe('pass')
    expect(checksOf([{ conclusion: 'SUCCESS' }, { status: 'IN_PROGRESS', conclusion: '' }])).toBe('pending')
    expect(checksOf([{ status: 'IN_PROGRESS' }, { conclusion: 'FAILURE' }])).toBe('fail')
    expect(checksOf([{ state: 'ERROR' }])).toBe('fail')
  })

  it('maps gh output', () => {
    const p = toPrInfo({ number: 3, url: 'u', title: 't', state: 'OPEN', isDraft: true, headRefName: 'h', baseRefName: 'b', reviewDecision: 'CHANGES_REQUESTED', mergeable: 'CONFLICTING', statusCheckRollup: [] })
    expect(p).toMatchObject({ state: 'draft', review: 'changes', conflicts: true, checks: 'none' })
    expect(toPrInfo({ number: 3, url: 'u', title: 't', state: 'MERGED', isDraft: false, headRefName: 'h', baseRefName: 'b' }).state).toBe('merged')
  })

  it('picks the one step that fits, most urgent first', () => {
    expect(nextStep(s, state({ pr: pr({ state: 'merged' }) }), 0)?.kind).toBe('merged')
    expect(nextStep(s, state({ pr: pr({ state: 'closed' }) }), 0)?.kind).toBe('closed')
    expect(nextStep(s, state({ pr: pr({ conflicts: true, checks: 'fail' }) }), 1)?.kind).toBe('conflicts')
    const checks = nextStep(s, state({ pr: pr({ checks: 'fail' }) }), 1)
    expect(checks?.kind).toBe('checks')
    expect(checks?.prompt).toContain('gh pr checks 12')
    expect(nextStep(s, state({ pr: pr({ review: 'changes' }) }), 1)?.prompt).toContain('#12')
    expect(nextStep(s, state({ upstream: { ahead: 2, behind: 0 }, pr: pr() }), 2)?.label).toBe('Push 2 commits')
    expect(nextStep(s, state({ upstream: null }), 3)?.kind).toBe('open-pr')
    expect(nextStep(s, state({ pr: pr() }), 1)).toBeNull()
    expect(nextStep(s, state({ upstream: null }), 0)).toBeNull()
  })

  it('tells the agent where it stands', () => {
    expect(sessionContext(s, state({ upstream: null }))).toContain('Not pushed to origin yet')
    const open = sessionContext(s, state({ pr: pr({ checks: 'fail' }) }))
    expect(open).toContain('Pull request #12')
    expect(open).toContain('Do not open another one')
    expect(open).toContain('Checks: fail')
    expect(sessionContext(s, state({ pr: pr({ state: 'merged' }) }))).toContain('do not push more work')
  })

  it('notifies on changes that need you, never on the first read', () => {
    const sess = { id: 'a', title: 'Fix cart totals' } as Session
    expect(prNote(sess, undefined, state({ pr: pr({ state: 'merged' }) }))).toBeNull()
    expect(prNote(sess, state({ pr: pr() }), state({ pr: pr({ state: 'merged' }) }))?.title).toBe('#12 merged')
    expect(prNote(sess, state({ pr: pr() }), state({ pr: pr({ checks: 'fail' }) }))?.title).toBe('Checks failed on #12')
    expect(prNote(sess, state({ pr: pr({ checks: 'fail' }) }), state({ pr: pr({ checks: 'fail' }) }))).toBeNull()
    expect(prNote(sess, state({ pr: pr() }), state({ pr: pr({ review: 'approved' }) }))?.title).toBe('#12 approved')
    expect(prNote(sess, state({ pr: pr() }), state({ pr: pr({ conflicts: true }) }))?.title).toBe('#12 has conflicts')
  })
})

describe('worktrees on existing branches', () => {
  const sh = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, ...a], { stdio: 'pipe' }).toString()
  function setup() {
    const root = mkdtempSync(join(tmpdir(), 'br-'))
    const origin = join(root, 'origin.git')
    const repo = join(root, 'repo')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
    execFileSync('git', ['clone', '-q', origin, repo], { stdio: 'pipe' })
    for (const [k, v] of [['user.name', 'T'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']]) sh(repo, 'config', k, v)
    writeFileSync(join(repo, 'a.txt'), 'a')
    sh(repo, 'add', '.')
    sh(repo, 'commit', '-qm', 'first')
    sh(repo, 'push', '-q', 'origin', 'main')
    return { root, repo }
  }

  it('checks out a branch that is only on origin, tracking it, and counts unpushed commits', async () => {
    const { root, repo } = setup()
    sh(repo, 'checkout', '-qb', 'feature/x')
    writeFileSync(join(repo, 'b.txt'), 'b')
    sh(repo, 'add', '.')
    sh(repo, 'commit', '-qm', 'feature')
    sh(repo, 'push', '-q', 'origin', 'feature/x')
    sh(repo, 'checkout', '-q', 'main')
    sh(repo, 'branch', '-qD', 'feature/x')
    const wt = join(root, 'wt')
    await addExistingWorktree(repo, wt, 'feature/x')
    expect(sh(wt, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('feature/x')
    expect(await upstreamOf(wt)).toEqual({ ahead: 0, behind: 0 })
    writeFileSync(join(wt, 'c.txt'), 'c')
    sh(wt, 'add', '.')
    sh(wt, 'commit', '-qm', 'more')
    expect(await upstreamOf(wt)).toEqual({ ahead: 1, behind: 0 })
    expect(await baseRef(repo, 'main')).toBe('main')
  })

  it('explains a branch checked out elsewhere, and a branch that does not exist', async () => {
    const { root, repo } = setup()
    await expect(addExistingWorktree(repo, join(root, 'w1'), 'main')).rejects.toThrow(/checked out in/)
    await expect(addExistingWorktree(repo, join(root, 'w2'), 'nope')).rejects.toThrow(/No branch nope/)
    expect(await upstreamOf(repo)).toEqual({ ahead: 0, behind: 0 })
  })
})
