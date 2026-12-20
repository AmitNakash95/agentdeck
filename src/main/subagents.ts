import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs'
import type { SubAgent } from '../shared/types'

/**
 * The agents a Claude Code session spawned (its Agent / Task tool), from its transcript: what each was asked to do,
 * of which kind, and whether it is still working. A foreground agent is done when its tool call has a result; one run
 * in the background is done when the transcript reports its task finished (a task-notification naming the call).
 */

const TOOLS = new Set(['Agent', 'Task'])

interface Block {
  type?: string
  id?: string
  name?: string
  input?: { description?: string; subagent_type?: string; run_in_background?: boolean; prompt?: string }
  tool_use_id?: string
  is_error?: boolean
}

export function parseSubagents(content: string): SubAgent[] {
  const byId = new Map<string, SubAgent & { background: boolean }>()
  const order: string[] = []
  for (const line of content.split('\n')) {
    if (!line.includes('"tool_use') && !line.includes('task-notification')) continue
    let j: { timestamp?: string; message?: { content?: Block[] | string } }
    try {
      j = JSON.parse(line)
    } catch {
      continue
    }
    const at = Date.parse(j.timestamp ?? '') || 0
    const blocks = Array.isArray(j.message?.content) ? j.message!.content : []
    for (const b of blocks) {
      if (b.type === 'tool_use' && b.id && b.name && TOOLS.has(b.name)) {
        byId.set(b.id, {
          id: b.id,
          description: String(b.input?.description ?? b.input?.prompt ?? 'Agent').slice(0, 120),
          kind: String(b.input?.subagent_type ?? 'general-purpose').slice(0, 60),
          state: 'running',
          startedAt: at,
          background: b.input?.run_in_background === true
        })
        order.push(b.id)
      } else if (b.type === 'tool_result' && b.tool_use_id) {
        const a = byId.get(b.tool_use_id)
        // A background agent's result only says it started.
        if (a && (!a.background || b.is_error)) Object.assign(a, { state: b.is_error ? 'failed' : 'done', endedAt: at })
      }
    }
    // Background completions arrive as a notification naming the call.
    if (line.includes('task-notification')) {
      for (const m of line.matchAll(/<tool-use-id>([^<]+)<\/tool-use-id>[\s\S]*?<status>(\w+)<\/status>/g)) {
        const a = byId.get(m[1])
        if (a && a.state === 'running') Object.assign(a, { state: m[2] === 'completed' ? 'done' : 'failed', endedAt: at })
      }
    }
  }
  return order.map((id) => {
    const { background: _b, ...a } = byId.get(id)!
    return a
  })
}

const cache = new Map<string, { key: string; agents: SubAgent[] }>()

/** Cached by size and modification time: transcripts only grow. */
export function readSubagents(file: string): SubAgent[] {
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch {
    return []
  }
  try {
    const st = fstatSync(fd)
    const key = `${st.size}:${st.mtimeMs}`
    const hit = cache.get(file)
    if (hit?.key === key) return hit.agents
    if (st.size > 200 * 1024 * 1024) return []
    const agents = parseSubagents(readFileSync(fd, 'utf8'))
    cache.set(file, { key, agents })
    return agents
  } finally {
    closeSync(fd)
  }
}
