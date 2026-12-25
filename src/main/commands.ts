import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { MODEL_NAME, type AgentId } from '../shared/types'
import { CONTEXT_POINTER, CONTEXT_WAIT } from '../shared/context'
import { invoke, quoteArg, quoteText } from './platform'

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
/** Where Ollama listens: OLLAMA_HOST, else localhost:11434. */
export function ollamaUrl(env: NodeJS.ProcessEnv = process.env): string {
  const h = (env.OLLAMA_HOST || '').trim()
  if (!h) return 'http://127.0.0.1:11434'
  const url = /^https?:\/\//.test(h) ? h : `http://${h}`
  return url.replace(/\/+$/, '').replace(/^(https?:\/\/)0\.0\.0\.0/, '$1127.0.0.1')
}

/** Environment that points Claude Code at Ollama's Anthropic-compatible API instead of Anthropic's. */
export function ollamaEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return { ANTHROPIC_BASE_URL: ollamaUrl(env), ANTHROPIC_AUTH_TOKEN: 'ollama', ANTHROPIC_API_KEY: '' }
}

/** Claude Code's model aliases (any full model id works too). */
export const CLAUDE_MODELS = ['opus', 'sonnet', 'haiku', 'opusplan']

/** Models Ollama has installed, newest first; empty when it is not running. */
export async function ollamaModels(fetchFn: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  try {
    const r = await fetchFn(`${ollamaUrl(env)}/api/tags`, { signal: AbortSignal.timeout(3000) })
    if (!r.ok) return []
    const body = (await r.json()) as { models?: { name?: string; modified_at?: string }[] }
    return (body.models ?? [])
      .filter((x) => typeof x.name === 'string' && MODEL_NAME.test(x.name))
      .sort((a, b) => String(b.modified_at).localeCompare(String(a.modified_at)))
      .map((x) => x.name!)
  } catch {
    return []
  }
}

/** A session's name as claude.ai lists it: one line, and never something that reads as a flag. */
export const remoteName = (title: string) => title.replace(/\s+/g, ' ').replace(/^[-\s]+/, '').trim() || 'AgentDeck session'

/** What the knowledge vault adds to an agent's command line: its notes server (already shell-quoted) and a sentence for it to read. */
export interface Extras {
  flags: string
  hint: string
}

/**
 * `initial`: the session has initial context (.agentdeck/INITIAL-CONTEXT.md). Claude Code and Ollama are pointed to it in
 * the system prompt on every start; Codex and Gemini in the first message of a new conversation (a resumed one has it).
 * Only the fixed pointer sentence is ever put on the command line, never the context text itself.
 */
export function agentCommand(agent: AgentId, bin: string, resume: boolean, cwd: string, prompt?: string, model?: string, extras?: Extras, initial = false, remote?: string): string {
  const base = invoke(bin)
  // A model the agent runs; checked by MODEL_NAME and quoted anyway.
  const m = model && MODEL_NAME.test(model) ? ` --model ${quoteArg(model)}` : ''
  // A first message (a Linear ticket) goes only to a new conversation, quoted for the shell. Codex and Gemini have no
  // system prompt to extend here, so their first message starts by pointing to the initial context.
  const lead = initial && (agent === 'codex' || agent === 'gemini') ? CONTEXT_POINTER : ''
  const message = lead ? (prompt ? `${lead}\n\n${prompt}` : `${lead} ${CONTEXT_WAIT}`) : prompt
  const first = message && !resume ? ` ${quoteText(message)}` : ''
  if (agent === 'claude' || agent === 'ollama') {
    const hint =
      'Lessons from earlier sessions on this repo are in .agentdeck/LEARNINGS.md, tools made for it (if any) in .agentdeck/TOOLS.md, and team skills (if any) in .agentdeck/SKILLS.md. Read them before you start. The branch and pull request of this session, and what to do with them, are in .agentdeck-session.md.'
    const cont = resume && hasClaudeConversation(cwd) ? ' --continue' : ''
    // Always with a name: --remote-control takes an optional value and would otherwise swallow the first message.
    const rc = agent === 'claude' && remote !== undefined ? ` --remote-control ${quoteText(remoteName(remote))}` : ''
    const text = initial ? `${hint} ${CONTEXT_POINTER}` : hint
    // --mcp-config takes any number of values: a flag must follow it, or it would swallow the first message.
    return `${base}${cont}${m}${rc}${extras?.flags ? ` ${extras.flags}` : ''} --append-system-prompt ${JSON.stringify(extras?.hint ? `${text} ${extras.hint}` : text)}${first}`
  }
  const x = extras?.flags ? ` ${extras.flags}` : ''
  if (agent === 'codex' && resume) return `${base}${x} resume --last${m}`
  if (agent === 'codex') return `${base}${m}${x}${first}`
  if (agent === 'gemini' && first) return `${base}${m} --prompt-interactive${first}`
  return `${base}${m}${first}`
}
