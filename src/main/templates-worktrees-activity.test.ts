import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Learning, Presence, Session } from '../shared/types'
import { diffActivity, type Snapshot } from './activity'
import { removeWorktree } from './git'
import { cleanBackupSkill, readBackup, writeBackup, type Backup } from '../shared/lessons'
import { similarity } from './knowledge/search'
import { normalize } from './tools/template'

const tmp = () => mkdtempSync(join(tmpdir(), 'adk-gaps3-'))
const sh = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd }).toString()

describe('command templates', () => {
  it('recognises links, branch names and commit hashes as values that change', () => {
    expect(normalize('curl https://example.com/a/b')?.text).toBe('curl <url>')
    expect(normalize('git merge fix/cart-total')?.text).toBe('git merge <branch>')
    expect(normalize('git show 1a2b3c4d')?.text).toBe('git show <hash>')
  })
})

describe('similarity', () => {
  it('compares short and empty texts without dividing by zero', () => {
    expect(similarity('', 'anything at all here')).toBe(0)
    expect(similarity('two words', 'two words')).toBe(1)
    expect(similarity('one', 'two')).toBe(0)
  })
})

describe('removeWorktree', () => {
  const repo = () => {
    const d = tmp()
    sh(d, 'init', '-q', '-b', 'main')
    writeFileSync(join(d, 'f'), '1')
    sh(d, 'add', '.')
    sh(d, '-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'i')
    return d
  }
  it('removes a worktree and deletes its branch on request', async () => {
    const d = repo()
    const wt = join(tmp(), 'wt')
    sh(d, 'worktree', 'add', '-q', '-b', 'agent/x', wt)
    await removeWorktree(d, wt, 'agent/x', true)
    expect(existsSync(wt)).toBe(false)
    expect(sh(d, 'branch', '--list', 'agent/x').trim()).toBe('')
  })
})

describe('activity feed', () => {
  const p = (o: Partial<Presence> = {}): Presence => ({ id: 'p', repo: 'github.com/a/shop', user: 'Dana', machine: 'm', title: 't', branch: 'b', agent: 'claude', status: 'running', updatedAt: '2026-01-01T00:00:00Z', teamId: 't1', ...o })
  const empty: Snapshot = { presence: [], lessons: [], shared: [], mine: [] }
  const lesson = (id: string, author = 'Dana'): Learning & { teamId: string } => ({ id, repo: 'github.com/a/shop', text: 'x', author, session: 's', agent: 'claude', createdAt: '', teamId: 't1' })
  const mine = (o: Partial<Session> = {}) => ({ id: 's1', title: 'Fix', repoKey: 'github.com/a/shop', status: 'running', ...o }) as Session
  const args = [() => 'Amit', () => 't1'] as const

  it('does not repeat what it already told about', () => {
    const prev: Snapshot = { ...empty, lessons: [lesson('l1')], shared: [{ teamId: 't1', kind: 'tool', id: 'x', name: 'n', author: 'a' }] }
    const next: Snapshot = { ...prev, lessons: [lesson('l1'), lesson('l2', 'Amit')], shared: [...prev.shared, { teamId: 't1', kind: 'skill', id: 'y', name: 'review', author: 'a', repo: 'github.com/a/shop' }] }
    const ev = diffActivity(prev, next, ...args)
    expect(ev.map((e) => [e.kind, e.who])).toEqual([['lesson', 'You'], ['skill', 'a']])
  })

  it('tells about your own new sessions, and a pull request that appears or merges', () => {
    const pr = (state: string) => ({ number: 5, title: 'T', url: 'u', state }) as never
    expect(diffActivity(empty, { ...empty, mine: [mine()] }, ...args)[0]).toMatchObject({ kind: 'started', who: 'You' })
    const opened = diffActivity({ ...empty, mine: [mine()] }, { ...empty, mine: [mine({ branchState: { pr: pr('open') } as never })] }, ...args)
    expect(opened[0].kind).toBe('pr')
    const merged = diffActivity({ ...empty, mine: [mine({ branchState: { pr: pr('open') } as never })] }, { ...empty, mine: [mine({ branchState: { pr: pr('merged') } as never })] }, ...args)
    expect(merged[0].kind).toBe('merged')
  })

  it('knows a session finished when it is marked exited', () => {
    const ev = diffActivity({ ...empty, presence: [p()] }, { ...empty, presence: [p({ status: 'exited' })] }, ...args)
    expect(ev[0].kind).toBe('finished')
  })
})

describe('backup files', () => {
  const lesson = (id: string): Learning => ({ id, repo: 'github.com/acme/app', text: 'Run make db first', author: 'Dana', session: 's', agent: 'claude', createdAt: '2026-01-01T00:00:00.000Z' })
  const tool = (id: string, repoKey: string, at: number) => ({ id, pattern: 'repeat' as const, repoKey, repoName: repoKey, type: 'command' as const, name: `t${id}`, description: 'd', content: 'make test', acceptedAt: at })
  const skill = (name: string, teamName: string) => ({ teamName, teamId: 't', name, description: 'd', author: 'Dana', files: [{ path: 'SKILL.md', content: '# s' }] })

  it('orders projects, teams and skills the same way every time, and reads them back', () => {
    const b = {
      exportedAt: '2026-01-01T00:00:00.000Z',
      teams: [{ id: 't1', name: 'Zed', lessons: [lesson('00000000-0000-4000-8000-000000000001')], complete: true }],
      tools: { accepted: [tool('1', 'github.com/b/shop', 2), tool('2', 'github.com/a/shop', 1), tool('3', 'github.com/a/shop', 3)], dismissed: [] },
      skills: [skill('zeta', 'Team B'), skill('alpha', 'Team B'), skill('mid', 'Team A')]
    } as unknown as Backup
    const text = writeBackup(b)
    expect(text.indexOf('github.com/a/shop')).toBeLessThan(text.indexOf('github.com/b/shop'))
    expect(text.indexOf('Team A')).toBeLessThan(text.indexOf('Team B'))
    const back = readBackup(text)
    expect(back.skills?.map((s) => s.name).sort()).toEqual(['alpha', 'mid', 'zeta'])
    expect(back.tools?.accepted).toHaveLength(3)
  })

  it('refuses a skill that is malformed, too big, or has no SKILL.md', () => {
    const ok = skill('good', 'T')
    expect(cleanBackupSkill(ok as never)).not.toBeNull()
    expect(cleanBackupSkill({ ...ok, files: [{ path: 'notes.md', content: 'x' }] } as never)).toBeNull()
    expect(cleanBackupSkill({ ...ok, files: [{ path: 'SKILL.md', content: 'x'.repeat(400_001) }] } as never)).toBeNull()
    expect(cleanBackupSkill({ ...ok, files: [{ path: '../evil', content: 'x' }, { path: 'SKILL.md', content: 'x' }] } as never)).toBeNull()
    expect(cleanBackupSkill({ ...ok, name: 'Bad Name' } as never)).toBeNull()
    expect(cleanBackupSkill({ ...ok, files: [] } as never)).toBeNull()
  })
})
