import { describe, expect, it } from 'vitest'
import { needsYou, sessionState, type Session } from '../shared/types'
import { quietReason } from './handoff'
import { sessionNote } from './notify'
import { parseSubagents } from './subagents'

const line = (o: object) => JSON.stringify(o)
const use = (id: string, input: object, at = '2026-12-20T10:00:00Z') =>
  line({ timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Agent', input }] } })
const result = (id: string, at = '2026-12-20T10:01:00Z', isError = false) =>
  line({ timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'ok' }] } })

describe('session states', () => {
  it('reads what a session means for you', () => {
    expect(sessionState({ status: 'running' })).toBe('working')
    expect(sessionState({ status: 'waiting' })).toBe('needs-you')
    expect(sessionState({ status: 'waiting', attention: 'done' })).toBe('done')
    expect(sessionState({ status: 'exited', exitCode: 0 })).toBe('done')
    expect(sessionState({ status: 'exited', exitCode: 1 })).toBe('stopped')
    expect(sessionState({ status: 'exited' })).toBe('stopped')
    expect(sessionState({ status: 'waiting', attention: 'input', resolved: true })).toBe('resolved')
    expect(needsYou({ status: 'waiting', attention: 'done' })).toBe(false)
  })

  it('tells a question or a prompt from a finished turn', () => {
    expect(quietReason('Do you want to make this edit?\n❯ 1. Yes', 'Fixed it.')).toBe('input')
    expect(quietReason('> ', 'I fixed the cart totals and added a test.\nShould I also update the docs?')).toBe('input')
    expect(quietReason('> ', 'Which option do you prefer: A or B')).toBe('input')
    expect(quietReason('> ', 'Done: totals fixed, tests pass, committed as abc123.')).toBe('done')
    expect(quietReason('$ make test\nall green\n$ ', undefined)).toBe('done')
    expect(quietReason('Overwrite the file?\n', undefined)).toBe('input')
  })

  it('words the notification by state', () => {
    const s = { id: 'a', title: 'Fix cart', repoKey: 'github.com/acme/shop', status: 'waiting' } as Session
    expect(sessionNote({ ...s, attention: 'done' }, 'waiting').body).toMatch(/^Done/)
    expect(sessionNote({ ...s, attention: 'input' }, 'waiting').body).toMatch(/^Needs you/)
  })
})

describe('spawned agents', () => {
  it('follows foreground agents to their result', () => {
    const t = [use('a1', { description: 'Find the cart code', subagent_type: 'Explore' }), use('a2', { description: 'Review it' }), result('a1'), result('a2', undefined, true)].join('\n')
    expect(parseSubagents(t)).toEqual([
      { id: 'a1', description: 'Find the cart code', kind: 'Explore', state: 'done', startedAt: Date.parse('2026-12-20T10:00:00Z'), endedAt: Date.parse('2026-12-20T10:01:00Z') },
      { id: 'a2', description: 'Review it', kind: 'general-purpose', state: 'failed', startedAt: Date.parse('2026-12-20T10:00:00Z'), endedAt: Date.parse('2026-12-20T10:01:00Z') }
    ])
  })

  it('keeps a background agent running until its task notification', () => {
    const start = [use('b1', { description: 'Long audit', run_in_background: true }), result('b1')].join('\n')
    expect(parseSubagents(start)[0].state).toBe('running')
    const note = line({
      timestamp: '2026-12-20T10:05:00Z',
      message: { role: 'user', content: '<task-notification><tool-use-id>b1</tool-use-id><status>completed</status></task-notification>' }
    })
    expect(parseSubagents(`${start}\n${note}`)[0]).toMatchObject({ state: 'done', endedAt: Date.parse('2026-12-20T10:05:00Z') })
  })

  it('ignores other tools and broken lines', () => {
    const t = [line({ message: { content: [{ type: 'tool_use', id: 'x', name: 'Bash', input: {} }] } }), '{not json', ''].join('\n')
    expect(parseSubagents(t)).toEqual([])
  })
})
