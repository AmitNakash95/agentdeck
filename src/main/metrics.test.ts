import { describe, expect, it } from 'vitest'
import { parseClaudeUsage, parseCodexUsage } from './metrics'

const line = (o: unknown) => JSON.stringify(o)

describe('session metrics from transcripts', () => {
  it('Claude Code: counts typed prompts, tool calls, and each reply once', () => {
    const usage = { input_tokens: 10, output_tokens: 200, cache_read_input_tokens: 5000, cache_creation_input_tokens: 300 }
    const content = [
      line({ type: 'user', message: { content: 'Fix the login redirect' } }),
      line({ type: 'user', isMeta: true, message: { content: 'caveat' } }),
      line({ type: 'user', message: { content: '<command-name>/clear</command-name>' } }),
      // One reply written as two entries that repeat its usage.
      line({ type: 'assistant', timestamp: '2026-01-01T10:00:00Z', message: { id: 'm1', model: 'claude-opus-5-5', usage, content: [{ type: 'text', text: 'ok' }] } }),
      line({ type: 'assistant', timestamp: '2026-01-01T10:00:01Z', message: { id: 'm1', model: 'claude-opus-5-5', usage, content: [{ type: 'tool_use', id: 't1' }] } }),
      line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'done' }] } }),
      line({ type: 'user', message: { content: [{ type: 'text', text: 'now the tests' }] } }),
      line({ type: 'assistant', timestamp: '2026-01-01T10:01:00Z', message: { id: 'm2', model: 'claude-opus-5-5', usage: { ...usage, cache_read_input_tokens: 9000 }, content: [{ type: 'tool_use' }, { type: 'tool_use' }] } }),
      'not json'
    ].join('\n')
    const u = parseClaudeUsage(content)
    expect(u.turns).toBe(2)
    expect(u.toolCalls).toBe(3)
    expect(u.tokens).toEqual({ input: 20, output: 400, cacheRead: 14000, cacheWrite: 600 })
    expect(u.context).toBe(10 + 9000 + 300)
    expect(u.model).toBe('claude-opus-5-5')
  })

  it('Codex: takes the running totals, with cached input apart from fresh input', () => {
    const content = [
      line({ type: 'turn_context', payload: { model: 'gpt-5-codex' } }),
      line({ type: 'event_msg', payload: { type: 'user_message', message: 'go' } }),
      line({ type: 'response_item', payload: { type: 'function_call', name: 'shell' } }),
      line({
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: { total_token_usage: { input_tokens: 19702, cached_input_tokens: 13056, output_tokens: 125 }, last_token_usage: { input_tokens: 19702 }, model_context_window: 258400 }
        }
      })
    ].join('\n')
    const u = parseCodexUsage(content)
    expect(u).toMatchObject({ turns: 1, toolCalls: 1, context: 19702, contextWindow: 258400, model: 'gpt-5-codex' })
    expect(u.tokens).toEqual({ input: 6646, output: 125, cacheRead: 13056, cacheWrite: 0 })
  })
})
