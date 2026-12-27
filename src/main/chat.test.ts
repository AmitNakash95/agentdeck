import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Session } from '../shared/types'
import { claudeChat, codexChat, isTrusted, latestConversation, sessionChat, toolLine } from './chat'

const jsonl = (...rows: unknown[]) => rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n')
const said = (type: string, content: unknown, more = {}) => ({ type, message: { content }, ...more })

describe('a Claude conversation', () => {
  it('keeps what was said and one line per tool, marking the failed ones', () => {
    const chat = claudeChat(
      jsonl(
        'cut off line"}',
        '1',
        said('user', 'Fix the bug'),
        said('user', '<command-name>/model</command-name>'),
        said('user', 'hidden', { isMeta: true }),
        said('assistant', 'side', { isSidechain: true }),
        { type: 'summary' },
        said('assistant', [{ type: 'thinking' }, { type: 'text', text: 'On it' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test\necho' } }, { type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: '/a/b/App.tsx' } }]),
        said('user', [{ type: 'tool_result', tool_use_id: 't1', is_error: true }, { type: 'tool_result', tool_use_id: 'gone', is_error: true }]),
        said('assistant', 'x'.repeat(30_000)),
        said('assistant', undefined)
      )
    )
    expect(chat.slice(0, 4)).toEqual([
      { kind: 'user', text: 'Fix the bug' },
      { kind: 'agent', text: 'On it' },
      { kind: 'tool', text: 'Ran npm test', failed: true },
      { kind: 'tool', text: 'Edited App.tsx' }
    ])
    expect(chat).toHaveLength(5)
    expect(chat[4].text).toHaveLength(20_001)
  })
})

describe('a Codex conversation', () => {
  it('reads messages and commands', () => {
    const event = (type: string, message: string) => ({ type: 'event_msg', payload: { type, message } })
    const item = (payload: object) => ({ type: 'response_item', payload })
    expect(
      codexChat(
        jsonl(
          event('user_message', 'Hi'),
          event('user_message', '<environment_context>x</environment_context>'),
          event('agent_message', 'Hello'),
          item({ type: 'function_call', call_id: '1', name: 'exec_command', arguments: '{"cmd":"ls"}' }),
          item({ type: 'custom_tool_call', call_id: '2', name: 'apply_patch', arguments: '*** patch' }),
          item({ type: 'function_call_output', call_id: '1', output: 'Process exited with code 2' }),
          item({ type: 'custom_tool_call_output', call_id: '2', output: { exit_code: 0 } }),
          {}
        )
      )
    ).toEqual([
      { kind: 'user', text: 'Hi' },
      { kind: 'agent', text: 'Hello' },
      { kind: 'tool', text: 'Ran ls', failed: true },
      { kind: 'tool', text: 'Edited files' }
    ])
  })

  it('names other tools by what they were given', () => {
    expect(toolLine('shell', { command: ['bash', '-lc', 'pwd'] })).toBe('Ran pwd')
    expect(toolLine('WebSearch', { query: 'x' })).toBe('WebSearch x')
  })
})

describe('the conversation of a session', () => {
  let dir = ''
  const was = { claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME }
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ad-chat-'))
    process.env.CLAUDE_CONFIG_DIR = dir
    process.env.CODEX_HOME = dir
  })
  afterEach(() => {
    process.env.CLAUDE_CONFIG_DIR = was.claude
    process.env.CODEX_HOME = was.codex
    if (was.claude === undefined) delete process.env.CLAUDE_CONFIG_DIR
    if (was.codex === undefined) delete process.env.CODEX_HOME
    rmSync(dir, { recursive: true, force: true })
  })
  const session = (agent: string) => ({ agent, worktree: '/w/t', createdAt: Date.now() }) as Session

  it('reads the end of the newest transcript', () => {
    const folder = join(dir, 'projects', '-w-t')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'old.jsonl'), jsonl(said('user', 'old')))
    utimesSync(join(folder, 'old.jsonl'), new Date(0), new Date(0))
    writeFileSync(join(folder, 'new.jsonl'), jsonl(said('user', 'y'.repeat(1_100_000)), said('user', 'new')))
    expect(sessionChat(session('claude'))).toEqual([{ kind: 'user', text: 'new' }])
    expect(latestConversation('/w/t')).toBe('new')
    expect(latestConversation('/none')).toBeUndefined()
  })

  it('is empty before the agent wrote anything, or when the file cannot be read', () => {
    expect(sessionChat(session('codex'))).toEqual([])
    mkdirSync(join(dir, 'projects', '-w-t', 'folder.jsonl'), { recursive: true })
    expect(sessionChat(session('claude'))).toEqual([])
  })

  it('knows which folders you told Claude to trust', () => {
    expect(isTrusted('/w/t')).toBe(false)
    writeFileSync(join(dir, '.claude.json'), '{}')
    expect(isTrusted('/w/t')).toBe(false)
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ projects: { '/w': { hasTrustDialogAccepted: true } } }))
    expect(isTrusted('/w/t')).toBe(true)
    expect(isTrusted('/other')).toBe(false)
  })

  it('is not offered for other agents', () => {
    expect(sessionChat(session('shell'))).toBeNull()
  })
})
