import { describe, expect, it } from 'vitest'
import type { Learning, Presence, Session } from '../shared/types'
import { TeamWatch, sessionNote } from './notify'

const session = (over: Partial<Session> = {}): Session =>
  ({ id: 's1', title: 'Speed up search', repoKey: 'github.com/acme/shop', status: 'running', teamId: 't1', ...over }) as Session
const peer = (over: Partial<Presence> = {}): Presence => ({
  id: 'p1',
  repo: 'github.com/acme/shop',
  user: 'Dana',
  machine: 'dana-mbp',
  title: 'Search relevance',
  branch: 'agent/x',
  agent: 'claude',
  status: 'running',
  updatedAt: '',
  teamId: 't1',
  ...over
})
const lesson = (over: Partial<Learning> = {}): Learning & { teamId: string } => ({
  id: 'l1',
  repo: 'github.com/acme/shop',
  text: 'Run npm run seed first.',
  author: 'Dana',
  session: '',
  agent: 'claude',
  createdAt: '',
  teamId: 't1',
  ...over
})
const me = () => 'Maya'
const teamOf = (s: Session) => s.teamId ?? 'personal'

describe('sessionNote', () => {
  it('opens the session on click', () => {
    expect(sessionNote(session(), 'waiting')).toMatchObject({ kind: 'waiting', body: 'Waiting for you · shop', command: { type: 'open-session', id: 's1' } })
    expect(sessionNote(session(), 'exited').kind).toBe('done')
  })
})

describe('TeamWatch', () => {
  it('stays quiet on the first look, then reports only what is new', () => {
    const w = new TeamWatch()
    expect(w.diff([session()], [peer()], [lesson()], me, teamOf)).toEqual([])
    expect(w.diff([session()], [peer()], [lesson()], me, teamOf)).toEqual([])
    const notes = w.diff([session()], [peer(), peer({ id: 'p2', user: 'Nightly CI', machine: 'remote · claude-code' })], [lesson(), lesson({ id: 'l2' })], me, teamOf)
    expect(notes.map((n) => n.title)).toEqual(['Nightly CI (remote agent) started on shop', 'New lesson on shop'])
  })

  it('ignores other projects, other teams, ended sessions and your own lessons', () => {
    const w = new TeamWatch()
    w.diff([session()], [], [], me, teamOf)
    expect(
      w.diff(
        [session(), session({ id: 's2', repoKey: 'github.com/acme/billing', status: 'exited' })],
        [peer({ id: 'a', repo: 'github.com/acme/other' }), peer({ id: 'b', teamId: 't2' }), peer({ id: 'c', repo: 'github.com/acme/billing' })],
        [lesson({ author: 'Maya' })],
        me,
        teamOf
      )
    ).toEqual([])
  })

  it('folds a burst into one notification', () => {
    const w = new TeamWatch()
    w.diff([session()], [], [], me, teamOf)
    const notes = w.diff([session()], ['a', 'b', 'c', 'd'].map((id) => peer({ id })), [], me, teamOf)
    expect(notes).toHaveLength(1)
    expect(notes[0].title).toBe('4 updates from your team')
  })
})
