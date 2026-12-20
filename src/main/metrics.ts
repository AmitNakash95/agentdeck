import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs'
import type { Session, SessionMetrics } from '../shared/types'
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
    u.tokens.input += num(x.input_tokens)
    u.tokens.output += num(x.output_tokens)
    u.tokens.cacheRead += num(x.cache_read_input_tokens)
    u.tokens.cacheWrite += num(x.cache_creation_input_tokens)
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
      u.tokens = {
        input: num(t.input_tokens) - num(t.cached_input_tokens),
        output: num(t.output_tokens),
        cacheRead: num(t.cached_input_tokens),
        cacheWrite: num(t.cache_write_input_tokens)
      }
      u.context = num(info.last_token_usage?.input_tokens)
      if (num(info.model_context_window)) u.contextWindow = num(info.model_context_window)
    }
  }
  return u
}

function add(a: Usage, b: Usage): Usage {
  return {
    turns: a.turns + b.turns,
    toolCalls: a.toolCalls + b.toolCalls,
    tokens: {
      input: a.tokens.input + b.tokens.input,
      output: a.tokens.output + b.tokens.output,
      cacheRead: a.tokens.cacheRead + b.tokens.cacheRead,
      cacheWrite: a.tokens.cacheWrite + b.tokens.cacheWrite
    },
    // The latest conversation's context and model.
    context: b.context || a.context,
    contextWindow: b.contextWindow ?? a.contextWindow,
    model: b.model ?? a.model
  }
}

export function sessionMetrics(s: Session): SessionMetrics | null {
  if (s.agent !== 'claude' && s.agent !== 'codex') return null
  const files =
    s.agent === 'claude' ? claudeFiles(s.worktree) : (codexFiles([s.worktree], s.createdAt - 60_000).get(s.worktree) ?? [])
  const parse = s.agent === 'claude' ? parseClaudeUsage : parseCodexUsage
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
