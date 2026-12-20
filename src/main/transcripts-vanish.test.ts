import { describe, expect, it, vi } from 'vitest'
import type { Session } from '../shared/types'

// A transcript list that names files which are not there (deleted between the listing and the read).
vi.mock('./tools/reader', () => ({
  claudeFiles: (w: string) => (w === '/empty' ? [] : ['/nonexistent/dir/ghost.jsonl']),
  codexFiles: () => new Map()
}))
const { sessionMetrics, sessionRecap, parseClaudeUsage, parseCodexUsage, claudeRecap } = await import('./metrics')

const s = (worktree: string): Session => ({ id: 'a', agent: 'claude', worktree, createdAt: 0 }) as Session

describe('transcripts that vanish or have odd lines', () => {
  it('counts nothing for a transcript file that is gone', () => {
    expect(sessionMetrics(s('/w'))).toMatchObject({ turns: 0, toolCalls: 0 })
  })

  it('has no recap when there is no transcript, or the file cannot be read', () => {
    expect(sessionRecap(s('/empty'))).toEqual({ asks: [], lastReport: '' })
    expect(sessionRecap(s('/w'))).toEqual({ asks: [], lastReport: '' })
  })

  it('skips blank lines, lines that are not JSON, and side or meta messages', () => {
    const user = JSON.stringify({ type: 'user', message: { content: 'Do the thing' } })
    const side = JSON.stringify({ type: 'user', isSidechain: true, message: { content: 'sub-agent chatter' } })
    const meta = JSON.stringify({ type: 'user', isMeta: true, message: { content: 'caveat' } })
    expect(claudeRecap(['', 'not json', side, meta, user, ''].join('\n')).asks).toEqual(['Do the thing'])
    expect(parseClaudeUsage('\n\n').turns).toBe(0)
    expect(parseCodexUsage('no type here\n\n').turns).toBe(0)
  })
})
