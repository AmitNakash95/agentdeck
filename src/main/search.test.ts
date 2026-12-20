import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { searchSessions, snippet } from './search'
import type { Session } from '../shared/types'

const saved = process.env.CLAUDE_CONFIG_DIR
afterEach(() => {
  process.env.CLAUDE_CONFIG_DIR = saved
})

describe('search across sessions', () => {
  it('finds what you asked, what the agent said, and terminal output, newest first', () => {
    const config = mkdtempSync(join(tmpdir(), 'claude-'))
    process.env.CLAUDE_CONFIG_DIR = config
    const worktree = '/tmp/wt/fix-cart'
    const dir = join(config, 'projects', worktree.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'c.jsonl'),
      [
        { type: 'user', message: { content: 'Round the cart totals' } },
        { type: 'assistant', message: { content: [{ type: 'text', text: 'Totals now round to cents in cart.ts' }] } }
      ]
        .map((l) => JSON.stringify(l))
        .join('\n')
    )
    const sessions = [
      { id: 'a', agent: 'claude', worktree, createdAt: 0 },
      { id: 'b', agent: 'shell', worktree: '/tmp/none', createdAt: 0 }
    ] as Session[]
    const backlog = (id: string) => (id === 'b' ? '\x1b[32mcart totals OK\x1b[0m' : '')
    const hits = searchSessions(sessions, 'TOTALS', backlog)
    expect(hits).toEqual([
      { id: 'a', matches: [{ who: 'agent', text: 'Totals now round to cents in cart.ts' }, { who: 'you', text: 'Round the cart totals' }] },
      { id: 'b', matches: [{ who: 'terminal', text: 'cart totals OK' }] }
    ])
    expect(searchSessions(sessions, 'x', backlog)).toEqual([])
  })

  it('cuts a snippet around the match', () => {
    const long = `${'a'.repeat(300)}needle${'b'.repeat(300)}`
    const s = snippet(long, 300, 6)
    expect(s).toContain('needle')
    expect(s.startsWith('…') && s.endsWith('…')).toBe(true)
    expect(s.length).toBeLessThan(150)
  })
})
