import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Presence, Session } from '../shared/types'
import { ActivityLog, diffActivity, type Snapshot } from './activity'

const p = (over: Partial<Presence> = {}): Presence => ({
  id: 'p1',
  repo: 'github.com/acme/shop',
  user: 'Dana',
  machine: 'dana-mac',
  title: 'Speed up search',
  branch: 'agent/search',
  agent: 'claude',
  status: 'running',
  updatedAt: '2026-12-20T10:00:00Z',
  teamId: 't1',
  ...over
})
const empty: Snapshot = { presence: [], lessons: [], shared: [], mine: [] }
const me = () => 'Amit'
const teamOf = () => 't1'
const mine = (over: Partial<Session> = {}) => ({ id: 's1', title: 'Fix cart', repoKey: 'github.com/acme/shop', status: 'running', ...over }) as Session

describe('team activity', () => {
  it('sets a baseline first, then reports what changed', () => {
    expect(diffActivity(null, { ...empty, presence: [p()] }, me, teamOf)).toEqual([])
    const started = diffActivity(empty, { ...empty, presence: [p(), p({ id: 'p2', machine: 'remote-mcp', user: 'ci-bot' })] }, me, teamOf)
    expect(started.map((e) => [e.kind, e.who])).toEqual([
      ['started', 'Dana'],
      ['started', 'ci-bot (remote agent)']
    ])
    const ended = diffActivity({ ...empty, presence: [p()] }, empty, me, teamOf)
    expect(ended[0]).toMatchObject({ kind: 'finished', who: 'Dana', project: 'shop' })
  })

  it('reports lessons, approved skills and tools, and your pull requests and resolved sessions', () => {
    const lesson = { id: 'l1', repo: 'github.com/acme/shop', text: 'Run make fast', author: 'Amit', session: 's', agent: 'claude' as const, createdAt: '', teamId: 't1' }
    const next: Snapshot = {
      presence: [],
      lessons: [lesson],
      shared: [{ teamId: 't1', kind: 'skill', id: 'k1', name: 'release-notes', author: 'Dana' }],
      mine: [mine({ resolved: true, branchState: { upstream: null, next: null, checkedAt: 0, pr: { number: 4, url: 'https://github.com/acme/shop/pull/4', title: 'Fix cart', state: 'merged', head: 'h', base: 'main', checks: 'pass', review: null, conflicts: false } } })]
    }
    const ev = diffActivity({ ...empty, mine: [mine()] }, next, me, teamOf)
    expect(ev.map((e) => [e.kind, e.who])).toEqual([
      ['lesson', 'You'],
      ['skill', 'Dana'],
      ['merged', 'You'],
      ['resolved', 'You']
    ])
    expect(ev.find((e) => e.kind === 'merged')?.url).toContain('/pull/4')
  })

  it('keeps the newest 300, once each, on disk', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'act-')), 'activity.json')
    const log = new ActivityLog(file)
    const e = (id: string) => ({ id, at: '', teamId: 't1', kind: 'started' as const, who: 'Dana', project: 'shop', text: id })
    expect(log.add([e('a'), e('b')])).toBe(true)
    expect(log.add([e('a')])).toBe(false)
    expect(new ActivityLog(file).list().map((x) => x.id)).toEqual(['b', 'a'])
    log.add(Array.from({ length: 400 }, (_, i) => e(`x${i}`)))
    expect(new ActivityLog(file).list()).toHaveLength(300)
    expect(log.list('other')).toEqual([])
  })
})
