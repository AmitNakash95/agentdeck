import { describe, expect, it } from 'vitest'
import type { Learning } from '../shared/types'
import { NewsTracker, newsNote } from './lessonnews'

const start = Date.parse('2026-12-22T10:00:00Z')
const l = (id: string, createdAt: string, extra: Partial<Learning> = {}): Learning => ({ id, repo: 'r', text: `lesson ${id}`, author: 'Dana', session: 'x', agent: 'claude', createdAt, ...extra })
const me = { author: 'Amit', session: 'checkout' }
const before = l('old', '2026-12-21T10:00:00Z')
const after = l('new', '2026-12-22T10:05:00Z')

describe('new lessons for a session', () => {
  it('counts what arrived after the agent started, and lessons approved later, but not what was already there', () => {
    const t = new NewsTracker()
    expect(t.update('s', [after], me)).toEqual([]) // never started
    t.start('s', start)
    expect(t.update('s', [], me)).toEqual([])
    expect(t.update('s', [before, after], me)).toEqual([{ id: 'new', text: 'lesson new', author: 'Dana' }])
    const approvedLate = l('late', '2026-12-20T10:00:00Z')
    expect(t.update('s', [before, after, approvedLate], me).map((n) => n.id)).toEqual(['late', 'new'])
    t.markSeen('s', ['new', 'late'])
    expect(t.update('s', [before, after, approvedLate], me)).toEqual([])
  })

  it('leaves out what this session saved itself, and starts again with a new agent', () => {
    const t = new NewsTracker()
    t.start('s', start)
    const mine = l('mine', '2026-12-22T11:00:00Z', { author: 'Amit', session: 'checkout' })
    expect(t.update('s', [mine], me)).toEqual([])
    t.start('s', Date.parse('2026-12-22T12:00:00Z'))
    expect(t.update('s', [after], me)).toEqual([])
    t.forget('s')
    expect(t.update('s', [after], me)).toEqual([])
    t.markSeen('s', ['new'])
  })

  it('knows when you have something half typed', () => {
    const t = new NewsTracker()
    t.typed('s', 'x') // unknown session: nothing
    t.start('s', start)
    t.typed('s', 'fix the')
    expect(t.hasDraft('s')).toBe(true)
    t.typed('s', '\x1b[A')
    expect(t.hasDraft('s')).toBe(true)
    t.typed('s', '\r')
    expect(t.hasDraft('s')).toBe(false)
    t.typed('s', 'oops')
    t.typed('s', '\x03')
    expect(t.hasDraft('s')).toBe(false)
  })

  it('writes one line with no control characters, however the lessons are written', () => {
    const note = newsNote([{ id: '1', text: 'first\nline\r\x1b[31m red \x03', author: 'd' }])
    expect(note).toContain('a lesson for this repo')
    expect(note).toContain('"first line [31m red"')
    expect(/[\x00-\x1f\x7f-\x9f]/.test(note)).toBe(false)
    const many = newsNote(Array.from({ length: 7 }, (_, i) => ({ id: String(i), text: 'x'.repeat(300), author: 'd' })))
    expect(many).toContain('7 lessons')
    expect(many).toContain('and 2 more')
    expect(many.length).toBeLessThan(1000)
  })
})
