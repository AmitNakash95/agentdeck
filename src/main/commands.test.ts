import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { agentCommand, hasClaudeConversation } from './commands'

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

  it('resumes Codex with its own flag', () => {
    expect(agentCommand('codex', '/bin/codex', true, cwd)).toMatch(/resume --last$/)
    expect(agentCommand('codex', '/bin/codex', false, cwd)).not.toContain('resume')
  })

  it('quotes paths with spaces and quotes', () => {
    expect(agentCommand('gemini', "/Users/o'neil/my tools/gemini", false, cwd)).toContain('my tools')
  })
})
