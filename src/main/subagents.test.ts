import { appendFileSync, mkdtempSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseSubagents, readSubagents } from './subagents'

const line = (o: unknown) => JSON.stringify(o)
const spawn = (id: string, at: string, input: Record<string, unknown>, name = 'Agent') =>
  line({ timestamp: at, message: { content: [{ type: 'tool_use', id, name, input }] } })
const result = (id: string, at: string, isError = false) => line({ timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError }] } })

describe('subagents from a transcript', () => {
  it('reads what each was asked, its kind, and when it ended', () => {
    const content = [
      spawn('a', '2026-12-01T10:00:00Z', { description: 'Find the API', subagent_type: 'Explore' }),
      spawn('b', '2026-12-01T10:00:01Z', { prompt: 'x'.repeat(200) }, 'Task'),
      spawn('c', '2026-12-01T10:00:02Z', {}, 'Bash'),
      result('a', '2026-12-01T10:01:00Z'),
      result('b', '2026-12-01T10:02:00Z', true),
      'not json "tool_use'
    ].join('\n')
    expect(parseSubagents(content)).toEqual([
      { id: 'a', description: 'Find the API', kind: 'Explore', state: 'done', startedAt: Date.parse('2026-12-01T10:00:00Z'), endedAt: Date.parse('2026-12-01T10:01:00Z') },
      { id: 'b', description: 'x'.repeat(120), kind: 'general-purpose', state: 'failed', startedAt: Date.parse('2026-12-01T10:00:01Z'), endedAt: Date.parse('2026-12-01T10:02:00Z') }
    ])
  })

  it('a background agent is done only when its task notification says so', () => {
    const started = [spawn('bg', '2026-12-01T10:00:00Z', { description: 'Long run', run_in_background: true }), result('bg', '2026-12-01T10:00:01Z')]
    expect(parseSubagents(started.join('\n'))[0].state).toBe('running')
    const note = (status: string) =>
      line({ timestamp: '2026-12-01T10:05:00Z', message: { content: `<task-notification><tool-use-id>bg</tool-use-id><status>${status}</status></task-notification>` } })
    expect(parseSubagents([...started, note('completed')].join('\n'))[0]).toMatchObject({ state: 'done', endedAt: Date.parse('2026-12-01T10:05:00Z') })
    expect(parseSubagents([...started, note('failed')].join('\n'))[0].state).toBe('failed')
  })
})

describe('readSubagents', () => {
  it('is empty for a missing file, and re-reads a transcript only when it changed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'adk-sub-'))
    expect(readSubagents(join(dir, 'missing.jsonl'))).toEqual([])
    const file = join(dir, 't.jsonl')
    writeFileSync(file, `${spawn('a', '2026-12-01T10:00:00Z', { description: 'One' })}\n`)
    const first = readSubagents(file)
    expect(first.map((a) => a.state)).toEqual(['running'])
    // Same size and time: the cached list itself comes back.
    expect(readSubagents(file)).toBe(first)
    appendFileSync(file, `${result('a', '2026-12-01T10:01:00Z')}\n`)
    utimesSync(file, new Date('2026-12-02'), new Date('2026-12-02'))
    expect(readSubagents(file).map((a) => a.state)).toEqual(['done'])
  })

  it('skips a transcript too large to read', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'adk-sub-')), 'huge.jsonl')
    writeFileSync(file, '')
    truncateSync(file, 200 * 1024 * 1024 + 1)
    expect(readSubagents(file)).toEqual([])
  })
})
