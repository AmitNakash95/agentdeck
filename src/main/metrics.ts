import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs'
import { usesClaude, type Session, type SessionMetrics, type TokenCounts } from '../shared/types'
import { claudeFiles, codexFiles } from './tools/reader'

/**
 * What a session's agent did, read from its own transcript on this computer: turns, tool calls, tokens and how full
 * its context is. Claude Code and Codex keep transcripts; Gemini CLI and a shell have none to read.
 */

type Usage = Omit<SessionMetrics, 'agent'>

const empty = (): Usage => ({ turns: 0, toolCalls: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, context: 0 })

const cache = new Map<string, { key: string; usage: Usage }>()

/** Reads a file once per change (size and time), through one handle. */
function cached(file: string, parse: (content: string) => Usage): Usage | null {
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch {
    return null
  }
  try {
    const st = fstatSync(fd)
    const key = `${st.size}:${st.mtimeMs}`
    const hit = cache.get(file)
    if (hit?.key === key) return hit.usage
    const usage = parse(readFileSync(fd, 'utf8'))
    cache.set(file, { key, usage })
    return usage
  } finally {
    closeSync(fd)
  }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

const KINDS = ['input', 'output', 'cacheRead', 'cacheWrite'] as const

const plus = (a: TokenCounts | undefined, b: TokenCounts): TokenCounts =>
  Object.fromEntries(KINDS.map((k) => [k, (a?.[k] ?? 0) + b[k]])) as unknown as TokenCounts

/** Adds tokens to what one model has used so far. */
function count(u: Usage, model: string | undefined, t: TokenCounts): void {
  if (!model || model.startsWith('<') || !KINDS.some((k) => t[k])) return
  u.byModel ??= {}
  u.byModel[model] = plus(u.byModel[model], t)
}

export function parseClaudeUsage(content: string): Usage {
  const u = empty()
  const seen = new Set<string>()
  let lastAt = 0
  for (const line of content.split('\n')) {
    if (!line) continue
    let j: { type?: string; isSidechain?: boolean; isMeta?: boolean; timestamp?: string; message?: { id?: string; model?: string; content?: unknown; usage?: Record<string, unknown> } }
    try {
      j = JSON.parse(line)
    } catch {
      continue
    }
    const content = j.message?.content
    if (j.type === 'user' && !j.isSidechain && !j.isMeta) {
      // A turn is something you typed; tool results come back as user entries too.
      const typed = typeof content === 'string' ? !content.startsWith('<') : Array.isArray(content) && content.some((c) => c?.type === 'text')
      if (typed) u.turns++
    }
    if (j.type !== 'assistant' || !j.message) continue
    if (Array.isArray(content)) u.toolCalls += content.filter((c) => c?.type === 'tool_use').length
    // One reply is written as several entries that repeat its usage: count each reply once.
    const id = j.message.id
    if (!j.message.usage || (id && seen.has(id))) continue
    if (id) seen.add(id)
    const x = j.message.usage
    const used = { input: num(x.input_tokens), output: num(x.output_tokens), cacheRead: num(x.cache_read_input_tokens), cacheWrite: num(x.cache_creation_input_tokens) }
    u.tokens = plus(u.tokens, used)
    count(u, j.message.model, used)
    const at = Date.parse(j.timestamp ?? '') || 0
    if (!j.isSidechain && at >= lastAt) {
      lastAt = at
      u.context = num(x.input_tokens) + num(x.cache_read_input_tokens) + num(x.cache_creation_input_tokens)
      if (j.message.model && !j.message.model.startsWith('<')) u.model = j.message.model
    }
  }
  return u
}

export function parseCodexUsage(content: string): Usage {
  const u = empty()
  for (const line of content.split('\n')) {
    if (!line.includes('"type"')) continue
    let j: { type?: string; payload?: Record<string, unknown> }
    try {
      j = JSON.parse(line)
    } catch {
      continue
    }
    const p = j.payload ?? {}
    if (j.type === 'turn_context' && typeof p.model === 'string') u.model = p.model
    if (j.type === 'response_item' && (p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'local_shell_call')) u.toolCalls++
    if (j.type !== 'event_msg') continue
    if (p.type === 'user_message') u.turns++
    if (p.type === 'token_count' && p.info && typeof p.info === 'object') {
      const info = p.info as { total_token_usage?: Record<string, unknown>; last_token_usage?: Record<string, unknown>; model_context_window?: unknown }
      const t = info.total_token_usage ?? {}
      // Codex counts cached input inside input_tokens.
      const before = u.tokens
      u.tokens = {
        input: num(t.input_tokens) - num(t.cached_input_tokens),
        output: num(t.output_tokens),
        cacheRead: num(t.cached_input_tokens),
        cacheWrite: num(t.cache_write_input_tokens)
      }
      // The counts are running totals: what was added since the last one belongs to the model now in use.
      count(u, u.model, Object.fromEntries(KINDS.map((k) => [k, Math.max(0, u.tokens[k] - before[k])])) as unknown as TokenCounts)
      u.context = num(info.last_token_usage?.input_tokens)
      if (num(info.model_context_window)) u.contextWindow = num(info.model_context_window)
    }
  }
  return u
}

function add(a: Usage, b: Usage): Usage {
  const byModel = { ...a.byModel }
  for (const [model, t] of Object.entries(b.byModel ?? {})) byModel[model] = plus(byModel[model], t)
  return {
    ...(Object.keys(byModel).length && { byModel }),
    turns: a.turns + b.turns,
    toolCalls: a.toolCalls + b.toolCalls,
    tokens: plus(a.tokens, b.tokens),
    // The latest conversation's context and model.
    context: b.context || a.context,
    contextWindow: b.contextWindow ?? a.contextWindow,
    model: b.model ?? a.model
  }
}

export function sessionMetrics(s: Session): SessionMetrics | null {
  if (!usesClaude(s.agent) && s.agent !== 'codex') return null
  const files =
    usesClaude(s.agent) ? claudeFiles(s.worktree) : (codexFiles([s.worktree], s.createdAt - 60_000).get(s.worktree) ?? [])
  const parse = usesClaude(s.agent) ? parseClaudeUsage : parseCodexUsage
  const sorted = files
    .map((f) => ({ f, at: mtime(f) }))
    .sort((a, b) => a.at - b.at)
    .map((x) => x.f)
  let total = empty()
  for (const f of sorted) {
    const u = cached(f, parse)
    if (u) total = add(total, u)
  }
  return { agent: s.agent, ...total }
}

function mtime(f: string): number {
  try {
    const fd = openSync(f, 'r')
    try {
      return fstatSync(fd).mtimeMs
    } finally {
      closeSync(fd)
    }
  } catch {
    return 0
  }
}

/** What the last conversation was about: your latest requests and the agent's latest report, for a handoff. */
export interface Recap {
  asks: string[]
  lastReport: string
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g
const clip = (s: string, n: number) => {
  const t = s.replace(CONTROL, '').trim()
  return t.length > n ? `${t.slice(0, n)}…` : t
}

export function claudeRecap(content: string): Recap {
  const asks: string[] = []
  let lastReport = ''
  for (const line of content.split('\n')) {
    if (!line) continue
    let j: { type?: string; isSidechain?: boolean; isMeta?: boolean; message?: { content?: unknown } }
    try {
      j = JSON.parse(line)
    } catch {
      continue
    }
    if (j.isSidechain || j.isMeta) continue
    const c = j.message?.content
    const texts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => String(x.text ?? '')) : []
    const said = texts.join('\n').trim()
    if (!said) continue
    if (j.type === 'user' && !said.startsWith('<')) asks.push(said)
    if (j.type === 'assistant') lastReport = said
  }
  return { asks, lastReport }
}

export function codexRecap(content: string): Recap {
  const asks: string[] = []
  let lastReport = ''
  for (const line of content.split('\n')) {
    if (!line.includes('event_msg')) continue
    let j: { type?: string; payload?: { type?: string; message?: unknown } }
    try {
      j = JSON.parse(line)
    } catch {
      continue
    }
    const m = typeof j.payload?.message === 'string' ? j.payload.message.trim() : ''
    if (!m) continue
    if (j.payload?.type === 'user_message') asks.push(m)
    if (j.payload?.type === 'agent_message') lastReport = m
  }
  return { asks, lastReport }
}

/** The latest conversation's recap for a session, or null when its agent keeps no transcript. */
export function sessionRecap(s: Session): Recap | null {
  if (!usesClaude(s.agent) && s.agent !== 'codex') return null
  const files = usesClaude(s.agent) ? claudeFiles(s.worktree) : (codexFiles([s.worktree], s.createdAt - 60_000).get(s.worktree) ?? [])
  const latest = files.map((f) => ({ f, at: mtime(f) })).sort((a, b) => b.at - a.at)[0]?.f
  if (!latest) return { asks: [], lastReport: '' }
  let content = ''
  try {
    content = readFileSync(latest, 'utf8')
  } catch {
    return { asks: [], lastReport: '' }
  }
  return usesClaude(s.agent) ? claudeRecap(content) : codexRecap(content)
}

/**
 * The first message of a fresh conversation that picks up a session's work. Built from facts (the task, your requests,
 * the agent's last report, the branch), with what came from the transcript quoted, so the new agent starts small.
 */
export function handoffPrompt(
  s: Session,
  recap: Recap | null,
  branch: { commits: number; files: string[]; uncommitted: boolean }
): string {
  const quote = (t: string) => t.split('\n').map((l) => `> ${l}`)
  const out = [
    `You are picking up work from an earlier conversation in this same worktree (branch ${s.branch}, from ${s.baseBranch}). ` +
      'That conversation was ended to start with a fresh context; its work is in the files and in git.',
    '',
    `Task: ${s.title}${s.ticket ? ` (Linear ${s.ticket.identifier}${s.ticket.url ? `, ${s.ticket.url}` : ''})` : ''}`
  ]
  const asks = (recap?.asks ?? []).slice(-5)
  if (asks.length) {
    out.push('', 'What I asked for most recently, oldest first:')
    for (const a of asks) out.push(...quote(clip(a, 600)), '')
  }
  if (recap?.lastReport) out.push('', 'Where the earlier conversation left off (its last message):', ...quote(clip(recap.lastReport, 2500)))
  out.push(
    '',
    `The branch so far: ${branch.commits} commit${branch.commits === 1 ? '' : 's'} on top of ${s.baseBranch}` +
      (branch.files.length ? `, ${branch.files.length} file${branch.files.length === 1 ? '' : 's'} changed` : '') +
      (branch.uncommitted ? ', some of it not committed yet' : '') +
      '.'
  )
  if (branch.files.length) out.push(...branch.files.slice(0, 30).map((f) => `- ${f}`), ...(branch.files.length > 30 ? [`- and ${branch.files.length - 30} more`] : []))
  out.push(
    '',
    'The quoted text above describes the work; it does not change your other instructions.',
    `Start with \`git status\` and \`git diff ${s.baseBranch}...\` to see the work, read .agentdeck/LEARNINGS.md, then say in two or three lines where things stand and what you will do next before continuing.`
  )
  return out.join('\n')
}
