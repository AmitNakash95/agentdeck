import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentId } from '../shared/types'
import { invoke, quoteArg } from './platform'

/**
 * Whether Claude Code saved a conversation for this folder. It keeps them in
 * <config>/projects/<path with every non-alphanumeric character as '-'>/<id>.jsonl.
 * `claude --continue` fails with "No conversation found" when there is none.
 */
export function hasClaudeConversation(cwd: string): boolean {
  const config = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  const dir = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  try {
    return readdirSync(dir).some((f) => f.endsWith('.jsonl'))
  } catch {
    return false
  }
}

/** The command line for an agent. `resume` continues the agent's last conversation where there is one. */
export function agentCommand(agent: AgentId, bin: string, resume: boolean, cwd: string, prompt?: string): string {
  const base = invoke(bin)
  // A first message (a Linear ticket) goes only to a new conversation, quoted for the shell.
  const first = prompt && !resume ? ` ${quoteArg(prompt)}` : ''
  if (agent === 'claude') {
    const hint =
      'Lessons from earlier sessions on this repo are in .agentdeck/LEARNINGS.md, tools made for it (if any) in .agentdeck/TOOLS.md, and team skills (if any) in .agentdeck/SKILLS.md. Read them before you start.'
    const cont = resume && hasClaudeConversation(cwd) ? ' --continue' : ''
    return `${base}${cont} --append-system-prompt ${JSON.stringify(hint)}${first}`
  }
  if (agent === 'codex' && resume) return `${base} resume --last`
  if (agent === 'gemini' && first) return `${base} --prompt-interactive${first}`
  return `${base}${first}`
}
