import { describe, expect, it, vi } from 'vitest'
import { ChatStream } from './chatstream'

const make = () => {
  const sent: any[] = []
  const state = vi.fn()
  const chat = new ChatStream((l) => sent.push(JSON.parse(l)), state)
  const get = (...rows: unknown[]) => chat.read(rows.map((r) => `${JSON.stringify(r)}\n`).join(''))
  return { chat, sent, state, get }
}
const delta = (text: string) => ({ type: 'stream_event', event: { delta: { type: 'text_delta', text } } })
const ask = (id: string, tool_name: string, input: object) => ({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name, input } })

describe('a live chat', () => {
  it('sends what was typed when Enter arrives', () => {
    const { chat, sent, state } = make()
    chat.write('\r')
    chat.write('\x1b[200~hello\nthere\x1b[201~')
    chat.write('\r')
    expect(sent).toEqual([{ type: 'user', message: { role: 'user', content: 'hello\nthere' } }])
    expect(state).toHaveBeenLastCalledWith('working')
    expect(chat.view()).toEqual({ busy: true, text: '' })
  })

  it('shows the reply as it is written, until the message or the turn is finished', () => {
    const { chat, state, get } = make()
    chat.read('a shell greeting\n{"type":"stream_')
    chat.read('event","event":{"delta":{"type":"text_delta","text":"Hi"}}}\n')
    get(delta(' there'), { ...delta('sub-agent'), parent_tool_use_id: 'x' }, null)
    expect(chat.view().text).toBe('Hi there')
    get({ type: 'assistant', message: { content: [{ type: 'text' }] } })
    expect(chat.view().text).toBe('')
    get(delta('a'), { type: 'stream_event', event: { type: 'message_start' } })
    expect(chat.view().text).toBe('')
    get({ type: 'result' })
    expect(state).toHaveBeenLastCalledWith('done')
  })

  it('asks before a tool runs, and passes your answer back', () => {
    const { chat, sent, state, get } = make()
    get(ask('1', 'Bash', { command: 'rm x' }), ask('2', 'Bash', { command: 'ls' }))
    expect(chat.view().ask).toMatchObject({ id: '1', title: 'Ran rm x' })
    chat.answer('1', false)
    expect(state).toHaveBeenLastCalledWith('asking')
    chat.answer('2', true)
    chat.answer('gone', true)
    expect(sent.map((s) => s.response.response.behavior)).toEqual(['deny', 'allow'])
    expect(state).toHaveBeenLastCalledWith('working')
  })

  it('offers the choices of a question and returns the ones picked', () => {
    const { chat, sent, get } = make()
    get(ask('q', 'AskUserQuestion', { questions: [{ question: 'Which?', options: [{ label: 'A' }] }] }))
    expect(chat.view().ask?.questions).toEqual([{ question: 'Which?', options: ['A'] }])
    chat.answer('q', true, { 'Which?': 'A' })
    expect(sent[0].response.response.updatedInput.answers).toEqual({ 'Which?': 'A' })
    get(ask('r', 'Bash', {}), { type: 'control_cancel_request', request_id: 'r' })
    expect(chat.view().ask).toBeUndefined()
  })

  it('can interrupt a turn', () => {
    const { chat, sent } = make()
    chat.interrupt()
    expect(sent[0].request).toEqual({ subtype: 'interrupt' })
  })
})
