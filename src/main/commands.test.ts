import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { agentCommand, hasClaudeConversation, remoteName } from './commands'

describe('agentCommand', () => {
  let cwd: string
  beforeEach(() => {
    process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), 'agentdeck-claude-'))
    cwd = join(tmpdir(), 'wt-' + Math.random().toString(36).slice(2))
  })

  it('points Claude Code at the shared lessons', () => {
    expect(agentCommand('claude', '/bin/claude', false, cwd)).toContain('.agentdeck/LEARNINGS.md')
  })

  // Regression: `claude --continue` fails with "No conversation found" in a folder with no saved conversation.
  it('only continues when Claude Code saved a conversation for the folder', () => {
    expect(agentCommand('claude', '/bin/claude', true, cwd)).not.toContain('--continue')
    const dir = join(process.env.CLAUDE_CONFIG_DIR!, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'abc.jsonl'), '{}')
    expect(hasClaudeConversation(cwd)).toBe(true)
    expect(agentCommand('claude', '/bin/claude', true, cwd)).toContain('--continue')
    expect(agentCommand('claude', '/bin/claude', false, cwd)).not.toContain('--continue')
  })

  describe('initial context', () => {
    const pointer = '.agentdeck/INITIAL-CONTEXT.md'

    it('points Claude Code and Ollama to it in the system prompt, on every start', () => {
      expect(agentCommand('claude', '/bin/claude', false, cwd, undefined, undefined, undefined, true)).toContain(pointer)
      expect(agentCommand('claude', '/bin/claude', true, cwd, undefined, undefined, undefined, true)).toContain(pointer)
      expect(agentCommand('ollama', '/bin/claude', false, cwd, undefined, 'qwen3-coder', undefined, true)).toContain(pointer)
      expect(agentCommand('claude', '/bin/claude', false, cwd)).not.toContain(pointer)
    })

    it('starts a new Codex or Gemini conversation with the pointer, before any task', () => {
      const codex = agentCommand('codex', '/bin/codex', false, cwd, undefined, undefined, undefined, true)
      expect(codex).toContain(pointer)
      expect(codex).toContain('wait for the person')
      const task = agentCommand('gemini', '/bin/gemini', false, cwd, 'Fix the build', undefined, undefined, true)
      expect(task).toContain('--prompt-interactive')
      expect(task.indexOf(pointer)).toBeLessThan(task.indexOf('Fix the build'))
      expect(task).not.toContain('wait for the person')
    })

    it('does not repeat itself when a Codex or Gemini conversation is resumed', () => {
      expect(agentCommand('codex', '/bin/codex', true, cwd, undefined, undefined, undefined, true)).not.toContain(pointer)
      expect(agentCommand('gemini', '/bin/gemini', true, cwd, undefined, undefined, undefined, true)).not.toContain(pointer)
    })

    it('never puts anything on the command line but a fixed sentence, which the shell cannot expand', () => {
      const claude = agentCommand('claude', '/bin/claude', false, cwd, undefined, undefined, undefined, true)
      const sentence = /--append-system-prompt "([^"]*)"/.exec(claude)![1]
      expect(sentence).not.toMatch(/[$`\\]/)
    })
  })

  it('resumes Codex with its own flag', () => {
    expect(agentCommand('codex', '/bin/codex', true, cwd)).toMatch(/resume --last$/)
    expect(agentCommand('codex', '/bin/codex', false, cwd)).not.toContain('resume')
  })

  it('quotes paths with spaces and quotes', () => {
    expect(agentCommand('gemini', "/Users/o'neil/my tools/gemini", false, cwd)).toContain('my tools')
  })
})

describe('models and local agents', async () => {
  const { agentCommand: cmd, ollamaUrl, ollamaEnv, ollamaModels } = await import('./commands')
  const { tmpdir } = await import('node:os')
  const { quoteArg: q } = await import('./platform')
  it('passes the model to every agent, quoted, and drops invalid names', () => {
    expect(cmd('claude', '/bin/claude', false, tmpdir(), undefined, 'opus')).toContain(` --model ${q('opus')}`)
    expect(cmd('codex', '/bin/codex', true, tmpdir(), undefined, 'gpt-5')).toContain(`resume --last --model ${q('gpt-5')}`)
    expect(cmd('gemini', '/bin/gemini', false, tmpdir(), 'go', 'gemini-pro')).toContain(`--model ${q('gemini-pro')} --prompt-interactive`)
    expect(cmd('ollama', '/bin/claude', false, tmpdir(), undefined, 'qwen3-coder:30b')).toContain('qwen3-coder:30b')
    expect(cmd('claude', '/bin/claude', false, tmpdir(), undefined, 'x; rm -rf ~')).not.toContain('--model')
  })
  it('points Claude Code at Ollama', () => {
    expect(ollamaUrl({})).toBe('http://127.0.0.1:11434')
    expect(ollamaUrl({ OLLAMA_HOST: '0.0.0.0:11500' })).toBe('http://127.0.0.1:11500')
    expect(ollamaUrl({ OLLAMA_HOST: 'https://gpu.local/' })).toBe('https://gpu.local')
    expect(ollamaEnv({})).toEqual({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:11434', ANTHROPIC_AUTH_TOKEN: 'ollama', ANTHROPIC_API_KEY: '' })
  })
  it('lists Ollama models newest first, and none when it is down', async () => {
    const ok = (async () =>
      new Response(JSON.stringify({ models: [{ name: 'old:7b', modified_at: '2026-01-01' }, { name: 'qwen3-coder', modified_at: '2026-12-01' }, { name: 'bad name' }] }))) as unknown as typeof fetch
    expect(await ollamaModels(ok, {})).toEqual(['qwen3-coder', 'old:7b'])
    const down = (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch
    expect(await ollamaModels(down, {})).toEqual([])
  })
})

describe('Remote Control', () => {
  it('is named, so the flag cannot swallow the first message, and only Claude Code takes it', () => {
    const cwd = join(tmpdir(), 'wt-rc')
    expect(agentCommand('claude', '/bin/claude', false, cwd, 'fix it', undefined, undefined, false, 'Fix checkout')).toMatch(/--remote-control 'Fix checkout' --append-system-prompt .* 'fix it'$/)
    expect(agentCommand('claude', '/bin/claude', false, cwd)).not.toContain('--remote-control')
    for (const agent of ['codex', 'gemini', 'ollama'] as const) expect(agentCommand(agent, '/bin/x', false, cwd, undefined, undefined, undefined, false, 'T')).not.toContain('--remote-control')
  })

  it('never passes a name that reads as a flag or breaks the line', () => {
    expect(remoteName('  --dangerously\n things ')).toBe('dangerously things')
    expect(remoteName('---')).toBe('AgentDeck session')
  })
})
