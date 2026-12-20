import { describe, expect, it } from 'vitest'
import type { Learning } from './types'
import { planImport, readBackup, writeBackup } from './lessons'

const l = (over: Partial<Learning> = {}): Learning => ({
  id: 'a1',
  repo: 'github.com/acme/shop',
  text: 'Run npm run seed before vitest.',
  author: 'Dana',
  session: 'Search tuning',
  agent: 'claude',
  createdAt: '2026-12-01T10:00:00.000Z',
  ...over
})

describe('lessons backup', () => {
  it('round-trips exactly, tricky text included', () => {
    const lessons = [
      l(),
      l({ id: 'b2', repo: 'github.com/acme/billing', text: 'Two lines:\n- a dash\n\n### not a heading\n<!-- lesson {"id":"fake"} --> and --> too', agent: 'codex', session: '' }),
      l({ id: 'c3', text: 'Unicode ✓ שלום', author: 'Sam "the" Okafor' })
    ]
    const backup = { exportedAt: '2026-12-20T09:00:00.000Z', teams: [{ id: 't1', name: 'Acme', lessons }, { id: 'personal', name: 'Personal', lessons: [] }] }
    const back = readBackup(writeBackup(backup))
    expect(back.exportedAt).toBe(backup.exportedAt)
    expect(back.teams.map((t) => [t.id, t.name])).toEqual([['t1', 'Acme'], ['personal', 'Personal']])
    const byId = (xs: Learning[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id))
    expect(byId(back.teams[0].lessons)).toEqual(byId(lessons))
  })

  it('reads as plain notes: preface, project headings, bylines', () => {
    const md = writeBackup({ exportedAt: '2026-12-20T09:00:00.000Z', teams: [{ id: 't1', name: 'Acme', lessons: [l()] }] })
    expect(md).toMatch(/^---\nformat: agentdeck-lessons\nversion: 1\n/)
    expect(md).toContain('For an AI agent reading this file')
    expect(md).toContain('### github.com/acme/shop')
    expect(md).toContain('- Run npm run seed before vitest.\n  — Dana, 2026-12-01 (Search tuning)')
  })

  it('refuses files that are not backups, or from a newer format', () => {
    expect(() => readBackup('# My notes')).toThrow(/not an AgentDeck lessons backup/)
    expect(() => readBackup('---\nformat: agentdeck-lessons\nversion: 9\n---')).toThrow(/newer AgentDeck/)
  })
})

describe('planImport', () => {
  it('sorts lessons into new, already there and conflicts', () => {
    const current = [l(), l({ id: 'b2', text: 'Old text' }), l({ id: 'c3', text: 'Same words' })]
    const incoming = [l(), l({ id: 'b2', text: 'New text' }), l({ id: 'x9', text: '  same   WORDS ' }), l({ id: 'n1', text: 'Brand new' }), l({ id: 'n1', text: 'Brand new' })]
    const plan = planImport(current, incoming)
    expect(plan.added.map((x) => x.id)).toEqual(['n1'])
    expect(plan.unchanged).toBe(2)
    expect(plan.conflicts.map((c) => [c.current.text, c.backup.text])).toEqual([['Old text', 'New text']])
  })
})
