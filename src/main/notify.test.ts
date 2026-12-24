import { describe, expect, it } from 'vitest'
import type { Learning, Presence, Session } from '../shared/types'
import { TeamWatch, inviteNotes, sessionNote } from './notify'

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
    expect(sessionNote(session(), 'waiting')).toMatchObject({ kind: 'waiting', body: 'Needs you · shop', command: { type: 'open-session', id: 's1' } })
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

describe('work plan invitations', () => {
  const plan = (over: object = {}) => ({ id: 'q1', name: 'Docs sprint', repo: 'github.com/acme/shop', owner: 'dana', mine: 'none', tasks: [{ assignee: 'me' }], ...over })
  const teams = (...queues: object[]) => [{ teamId: 't1', teamName: 'Acme', me: 'me', people: [{ id: 'dana', name: 'Dana' }], queues }] as unknown as Parameters<typeof inviteNotes>[0]

  it('announces an invitation once, by the inviter’s name, and opens that plan', () => {
    const seen = new Set<string>()
    expect(inviteNotes(teams(plan()), seen)).toEqual([
      { kind: 'invite', title: 'Dana invited you to “Docs sprint”', body: 'shop · Acme. Nothing runs until you approve.', command: { type: 'open-plan', key: 't1/q1' } }
    ])
    expect(inviteNotes(teams(plan()), seen)).toEqual([])
    expect(inviteNotes(teams(plan({ mine: 'changed', owner: 'gone' })), seen)[0].title).toBe('A teammate changed “Docs sprint”')
  })

  it('says nothing about your own, answered, or other people’s tasks', () => {
    const quiet = [plan({ owner: 'me' }), plan({ mine: 'approved' }), plan({ mine: 'declined' }), plan({ tasks: [{ assignee: 'lee' }] })]
    expect(inviteNotes(teams(...quiet), new Set())).toEqual([])
  })
})
