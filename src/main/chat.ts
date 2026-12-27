import { closeSync, fstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { usesClaude, type ChatItem, type Session } from '../shared/types'
import { claudeFiles, codexFiles } from './tools/reader'

// The conversation of a session, read from the transcript its agent writes. Only the end of a long one is read.
const TAIL = 1024 * 1024
const KEEP = 200
const LONGEST = 20_000

type Block = Record<string, unknown>

/** What the agent or a command adds to your side of a transcript, which you never typed. */
const INJECTED = /^<(command-|local-command-|system-reminder|task-notification|bash-|user_instructions|environment_context)/

function lines(content: string): Block[] {
  const out: Block[] = []
  for (const line of content.split('\n')) {
    if (!line) continue
    try {
      const j = JSON.parse(line)
      if (j && typeof j === 'object') out.push(j)
    } catch {
      // The line being written, or the cut start of the tail.
    }
  }
  return out
}

const clip = (s: string, max = LONGEST) => (s.length > max ? `${s.slice(0, max)}…` : s)
const oneLine = (s: unknown) => clip(String(s ?? '').trim().split('\n')[0], 160)

const VERBS: Record<string, string> = { Bash: 'Ran', Read: 'Read', Edit: 'Edited', Write: 'Wrote', Grep: 'Searched for', Glob: 'Listed', apply_patch: 'Edited files', exec_command: 'Ran', shell: 'Ran' }

export function toolLine(name: string, input: Block): string {
  const command = Array.isArray(input.command) ? input.command[input.command.length - 1] : (input.command ?? input.cmd)
  const file = typeof input.file_path === 'string' ? basename(input.file_path) : undefined
  const what = oneLine(command ?? file ?? input.pattern ?? input.description ?? input.url ?? input.query ?? '')
  return [VERBS[name] ?? name, what].filter(Boolean).join(' ')
}

export function claudeChat(content: string): ChatItem[] {
  const items: ChatItem[] = []
  const calls = new Map<string, ChatItem>()
  for (const j of lines(content)) {
    if (j.isSidechain || j.isMeta || j.isCompactSummary || (j.type !== 'user' && j.type !== 'assistant')) continue
    const c = (j.message as Block | undefined)?.content
    const blocks: Block[] = typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []
    for (const b of blocks) {
      if (b?.type === 'text') {
        const text = String(b.text ?? '').trim()
        if (text && !(j.type === 'user' && INJECTED.test(text))) items.push({ kind: j.type === 'user' ? 'user' : 'agent', text: clip(text) })
      } else if (b?.type === 'tool_use') {
        const item: ChatItem = { kind: 'tool', text: toolLine(String(b.name), (b.input ?? {}) as Block) }
        calls.set(String(b.id), item)
        items.push(item)
      } else if (b?.type === 'tool_result' && b.is_error) {
        const item = calls.get(String(b.tool_use_id))
        if (item) item.failed = true
      }
    }
  }
  return items.slice(-KEEP)
}

export function codexChat(content: string): ChatItem[] {
  const items: ChatItem[] = []
  const calls = new Map<string, ChatItem>()
  for (const j of lines(content)) {
    const p = (j.payload ?? {}) as Block
    if (j.type === 'event_msg' && (p.type === 'user_message' || p.type === 'agent_message')) {
      const text = String(p.message ?? '').trim()
      if (text && !INJECTED.test(text)) items.push({ kind: p.type === 'user_message' ? 'user' : 'agent', text: clip(text) })
    } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
      let input: Block = {}
      try {
        input = JSON.parse(String(p.arguments ?? '{}'))
      } catch {
        // A patch, not JSON: its name says enough.
      }
      const item: ChatItem = { kind: 'tool', text: toolLine(String(p.name), input ?? {}) }
      calls.set(String(p.call_id), item)
      items.push(item)
    } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
      const out = typeof p.output === 'string' ? p.output : JSON.stringify(p.output ?? '')
      const code = /(?:exited with code|Exit code:|"exit_code":)\s*(-?\d+)/.exec(out)?.[1]
      const item = calls.get(String(p.call_id))
      if (item && code !== undefined && code !== '0') item.failed = true
    }
  }
  return items.slice(-KEEP)
}

function tail(file: string): string {
  const fd = openSync(file, 'r')
  try {
    const { size } = fstatSync(fd)
    const buf = Buffer.alloc(Math.min(size, TAIL))
    const read = readSync(fd, buf, 0, buf.length, size - buf.length)
    return buf.toString('utf8', 0, read)
  } finally {
    closeSync(fd)
  }
}

const changed = (file: string): number => {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}

/** The id Claude Code resumes the newest conversation of a folder by. */
export function latestConversation(worktree: string): string | undefined {
  const latest = claudeFiles(worktree).map((f) => ({ f, at: changed(f) })).sort((a, b) => b.at - a.at)[0]?.f
  const id = latest && basename(latest, '.jsonl')
  return id && /^[\w-]+$/.test(id) ? id : undefined
}

/**
 * Whether you have answered Claude Code's "Trust this repository?" with yes. A chat runs it without that question, so
 * a chat starts only where the answer is already known. Trust covers the folders under the one it was given for.
 */
export function isTrusted(folder: string): boolean {
  let projects: Record<string, { hasTrustDialogAccepted?: boolean }>
  try {
    projects = JSON.parse(readFileSync(join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json'), 'utf8')).projects ?? {}
  } catch {
    return false
  }
  for (let at = folder; ; at = dirname(at)) {
    if (projects[at]?.hasTrustDialogAccepted) return true
    if (dirname(at) === at) return false
  }
}

/** The latest conversation of a session, or null when there is none to show for its agent. */
export function sessionChat(s: Session): ChatItem[] | null {
  const claude = usesClaude(s.agent)
  if (!claude && s.agent !== 'codex') return null
  const files = claude ? claudeFiles(s.worktree) : (codexFiles([s.worktree], s.createdAt - 60_000).get(s.worktree) ?? [])
  const latest = files.map((f) => ({ f, at: changed(f) })).sort((a, b) => b.at - a.at)[0]?.f
  if (!latest) return []
  try {
    return (claude ? claudeChat : codexChat)(tail(latest))
  } catch {
    return []
  }
}
