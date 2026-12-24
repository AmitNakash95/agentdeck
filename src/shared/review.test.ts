import { describe, expect, it } from 'vitest'
import { agentLabel, approvedOnly, cleanDecision, decisionKind, isApproved, lessonEvent, normText, sameLesson, similarLessons, suggestionVerdict, tally } from './review'
// @ts-expect-error the server is plain JavaScript
import { sameLesson as serverSameLesson } from '../../server/review.mjs'
import type { Decision, Learning } from './types'

const l = (id: string, patch: Partial<Learning> = {}): Learning => ({ id, repo: 'r', text: `lesson ${id}`, author: 'dana', session: 's', agent: 'claude', createdAt: '2026-01-01T00:00:00.000Z', ...patch })
const d = (id: string, patch: Partial<Decision> = {}): Decision => ({ id, repo: 'r', kind: 'suggested', subject: 'x', text: 't', actor: 'dana', by: 'agent', agent: 'claude', session: 's', at: new Date().toISOString(), ...patch })

describe('which lessons sessions read', () => {
  it('reads a lesson with no status as approved, and nothing else', () => {
    expect(isApproved(l('1'))).toBe(true)
    expect(isApproved(l('2', { status: 'suggested' }))).toBe(false)
    expect(isApproved(l('3', { status: 'rejected' }))).toBe(false)
    expect(approvedOnly([l('1'), l('2', { status: 'suggested' }), l('3', { status: 'rejected' })]).map((x) => x.id)).toEqual(['1'])
  })
})

describe('suggestionVerdict', () => {
  const cand = { repo: 'r', text: 'Use the staging key', author: 'dana', agent: 'claude', session: 's' }
  it('takes a new lesson', () => expect(suggestionVerdict(cand, [])).toBe('ok'))
  it('does not take text a person rejected or removed, in any spacing or case', () => {
    expect(suggestionVerdict(cand, [l('1', { text: ' use the  STAGING key', status: 'rejected' })])).toBe('rejected')
  })
  it('does not take text that is saved or waiting already, but only on the same project', () => {
    expect(suggestionVerdict(cand, [l('1', { text: 'Use the staging key' })])).toBe('duplicate')
    expect(suggestionVerdict(cand, [l('1', { text: 'Use the staging key', status: 'suggested' })])).toBe('duplicate')
    expect(suggestionVerdict(cand, [l('1', { text: 'Use the staging key', repo: 'other' })])).toBe('ok')
  })
})

describe('which two texts are the same lesson', () => {
  const long = 'Run the database migrations before the tests, or the login test fails'
  it.each([
    ['punctuation, case and articles', 'run database migrations before tests or login test fails.', long, true],
    ['a filler word left out', 'Run the database migrations before the tests, or the login test always fails on a clean checkout', 'Run the database migrations before the tests, or the login test always just fails on a clean checkout', true],
    ['a negation left out', 'Run the database migrations before the tests on the shared staging machine', 'Do not run the database migrations before the tests on the shared staging machine', false],
    ['another number', 'The server listens on port 8010 after it starts', 'The server listens on port 8787 after it starts', false],
    ['the order reversed', 'Copy the config from staging to production', 'Copy the config from production to staging', false],
    ['more detail than what is saved', `${long} with a timeout after thirty seconds`, long, false]
  ])('%s', (_name, a, b, same) => {
    expect(sameLesson(a, b)).toBe(same)
    expect(serverSameLesson(a, b)).toBe(same)
  })

  it('points a waiting lesson at a similar one of the same project, without dropping it', () => {
    const port = l('1', { text: 'A killed Unreal editor can leave a CrashReportClient holding port 8010; check lsof before opening the next editor', status: 'suggested' })
    const again = l('2', { text: 'After an Unreal crash the CrashReportClient keeps port 8010 busy; stop it before starting the editor again' })
    const other = l('3', { text: 'Seed data for the login tests lives in db/seed.sql and is loaded by make db-up' })
    expect(similarLessons([port], [again, other]).get('1')?.id).toBe('2')
    expect(similarLessons([port], [other]).size).toBe(0)
    expect(similarLessons([port], [{ ...again, repo: 'elsewhere' }]).size).toBe(0)
  })
})

describe('what a decision is called', () => {
  it('approve, edit, reject and remove', () => {
    const waiting = l('1', { status: 'suggested' })
    expect(decisionKind(waiting, 'approve')).toBe('approved')
    expect(decisionKind(waiting, 'approve', 'LESSON   1')).toBe('approved')
    expect(decisionKind(waiting, 'approve', 'something else')).toBe('edited')
    expect(decisionKind(waiting, 'reject')).toBe('rejected')
    expect(decisionKind(l('2'), 'reject')).toBe('removed')
  })
  it('writes an entry about a lesson, with the text before an edit and without an empty session', () => {
    const e = lessonEvent('edited', l('1'), { actor: 'amit', by: 'person' }, { before: 'old', text: 'new' })
    expect(e).toMatchObject({ kind: 'edited', subject: '1', text: 'new', before: 'old', actor: 'amit', by: 'person', agent: 'claude', session: 's', repo: 'r' })
    expect(Date.parse(e.at)).not.toBeNaN()
    const plain = lessonEvent('approved', l('2', { session: '' }), { actor: 'amit', by: 'person' })
    expect('session' in plain).toBe(false)
    expect('before' in plain).toBe(false)
    expect(plain.text).toBe('lesson 2')
    expect(plain.id).not.toBe(e.id)
  })
})

describe('tally', () => {
  it('counts each agent’s suggestions and what became of them, and what waits now', () => {
    const rows = tally(
      [d('1'), d('2'), d('3'), d('4', { agent: 'mcp' }), d('5', { kind: 'approved', by: 'person' }), d('6', { kind: 'edited', by: 'person' }), d('7', { kind: 'rejected', by: 'person' }), d('8', { kind: 'saved', by: 'person' }), d('9', { kind: 'removed', by: 'person' }), d('10', { kind: 'decision', agent: undefined })],
      [l('a', { status: 'suggested' }), l('b', { status: 'suggested', agent: 'mcp' }), l('c')]
    )
    expect(rows).toEqual([
      { agent: 'Claude Code', suggested: 3, approved: 2, edited: 1, rejected: 1, pending: 1 },
      { agent: 'Remote agent (MCP)', suggested: 1, approved: 0, edited: 0, rejected: 0, pending: 1 }
    ])
  })
  it('names agents', () => {
    expect(agentLabel('claude')).toBe('Claude Code')
    expect(agentLabel('mcp')).toBe('Remote agent (MCP)')
    expect(agentLabel('weird')).toBe('weird')
    expect(agentLabel(undefined)).toBe('Agent')
    expect(normText('  A  b\nC ')).toBe('a b c')
  })
})

describe('cleanDecision', () => {
  const ok = { id: 'abc-1', repo: 'r', kind: 'edited', subject: 'x', text: 'new', before: 'old', actor: 'amit', by: 'person', agent: 'claude', session: 's', at: '2026-01-01T00:00:00Z' } as const
  it('keeps a good entry, normalised', () => {
    expect(cleanDecision(ok)).toEqual({ ...ok, at: '2026-01-01T00:00:00.000Z' })
  })
  it('drops what cannot be an entry', () => {
    for (const bad of [null, undefined, 'x', {}, { ...ok, id: 'has space' }, { ...ok, id: '' }, { ...ok, repo: '' }, { ...ok, subject: '' }, { ...ok, kind: 'deleted' }, { ...ok, at: 'yesterday' }, { ...ok, at: undefined }])
      expect(cleanDecision(bad as never)).toBeNull()
  })
  it('bounds and cleans every field, and defaults who did it', () => {
    const e = cleanDecision({ ...ok, text: 'a\u202eb'.repeat(3000), before: undefined, actor: ' \u0007 ', by: 'robot' as never, agent: '', session: '' })!
    expect(e.text.length).toBe(4000)
    expect(e.text).not.toMatch(/\u202e/)
    expect(e).toMatchObject({ actor: 'unknown', by: 'person' })
    expect('before' in e || 'agent' in e || 'session' in e).toBe(false)
  })
})
