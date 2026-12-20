import { closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Reads what an agent did in a session from the transcript its CLI keeps on this computer. Nothing is uploaded and
 * no model is involved: each session becomes a list of steps (commands run, files read or edited) with their cost.
 */

export interface Step {
  kind: 'bash' | 'read' | 'edit' | 'search' | 'other'
  /** The command, or the file for read/edit, relative to the worktree. */
  raw: string
  ok: boolean
  /** The person said no to it at the agent's permission prompt. */
  rejected: boolean
  /** Size of what came back, in tokens (about 4 characters each). */
  outTokens: number
  /** From the call to its result. */
  ms: number
  at: number
}

const tokens = (s: string) => Math.ceil(s.length / 4)
const REJECTED = /doesn't want to proceed|tool use was rejected|rejected by (the )?user|user (denied|declined)/i

/** Paths inside the worktree become relative, so runs from different worktrees of a repo compare equal. */
function relativizer(worktree: string): (s: string) => string {
  const roots = new Set([worktree])
  try {
    roots.add(realpathSync(worktree))
  } catch {
    /* gone */
  }
  return (s) => {
    for (const r of roots) s = s.split(`${r}/`).join('').split(r).join('.')
    return s
  }
}

const text = (c: unknown): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x === 'object' && 'text' in x ? String(x.text) : '')).join('\n') : ''

/** Claude Code: <config>/projects/<worktree path with non-alphanumerics as '-'>/<conversation>.jsonl */
export function claudeFiles(worktree: string): string[] {
  const config = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  const dir = join(config, 'projects', worktree.replace(/[^a-zA-Z0-9]/g, '-'))
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => join(dir, f))
  } catch {
    return []
  }
}

export function parseClaude(content: string, worktree: string): Step[] {
  const rel = relativizer(worktree)
  const steps: Step[] = []
  const pending = new Map<string, Step>()
  for (const line of content.split('\n')) {
    if (!line.includes('"tool_')) continue
    let j: { type?: string; timestamp?: string; isSidechain?: boolean; message?: { content?: unknown } }
    try {
      j = JSON.parse(line)
    } catch {
      continue
    }
    // Subagents' work is counted with the agent that started them, not as separate steps.
    if (j.isSidechain || !Array.isArray(j.message?.content)) continue
    const at = Date.parse(j.timestamp ?? '') || 0
    for (const c of j.message.content as Record<string, unknown>[]) {
      if (j.type === 'assistant' && c.type === 'tool_use') {
        const input = (c.input ?? {}) as Record<string, unknown>
        const name = String(c.name)
        const file = typeof input.file_path === 'string' ? rel(input.file_path) : ''
        const step: Step =
          name === 'Bash' && typeof input.command === 'string'
            ? { kind: 'bash', raw: rel(input.command), ok: true, rejected: false, outTokens: 0, ms: 0, at }
            : name === 'Read'
              ? { kind: 'read', raw: file, ok: true, rejected: false, outTokens: 0, ms: 0, at }
              : ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)
                ? { kind: 'edit', raw: file, ok: true, rejected: false, outTokens: 0, ms: 0, at }
                : ['Grep', 'Glob'].includes(name)
                  ? { kind: 'search', raw: String(input.pattern ?? ''), ok: true, rejected: false, outTokens: 0, ms: 0, at }
                  : { kind: 'other', raw: name, ok: true, rejected: false, outTokens: 0, ms: 0, at }
        steps.push(step)
        pending.set(String(c.id), step)
      } else if (j.type === 'user' && c.type === 'tool_result') {
        const step = pending.get(String(c.tool_use_id))
        if (!step) continue
        pending.delete(String(c.tool_use_id))
        const out = text(c.content)
        step.outTokens = tokens(out)
        step.ms = Math.max(0, at - step.at)
        step.rejected = REJECTED.test(out.slice(0, 300))
        step.ok = !c.is_error && !step.rejected
      }
    }
  }
  return steps
}

/** Codex: ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl, matched to a session by the cwd in its first line. */
export function codexFiles(worktrees: string[], since: number): Map<string, string[]> {
  const root = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions')
  const want = new Map<string, string>()
  for (const w of worktrees) {
    want.set(w, w)
    try {
      want.set(realpathSync(w), w)
    } catch {
      /* gone */
    }
  }
  const found = new Map<string, string[]>()
  const walk = (dir: string, depth: number) => {
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const n of names) {
      const p = join(dir, n)
      if (depth < 3) walk(p, depth + 1)
      else if (n.startsWith('rollout-') && n.endsWith('.jsonl')) {
        try {
          if (statSync(p).mtimeMs < since) continue
        } catch {
          continue
        }
        const cwd = firstLineCwd(p)
        const w = cwd && want.get(cwd)
        if (w) found.set(w, [...(found.get(w) ?? []), p])
      }
    }
  }
  walk(root, 0)
  return found
}

function firstLineCwd(file: string): string | undefined {
  const fd = openSync(file, 'r')
  try {
    const buf = Buffer.alloc(256 * 1024)
    const n = readSync(fd, buf, 0, buf.length, 0)
    const line = buf.subarray(0, n).toString('utf8').split('\n')[0]
    const cwd = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(line)?.[1]
    return cwd ? JSON.parse(`"${cwd}"`) : undefined
  } catch {
    return undefined
  } finally {
    closeSync(fd)
  }
}

export function parseCodex(content: string, worktree: string): Step[] {
  const rel = relativizer(worktree)
  const steps: Step[] = []
  const pending = new Map<string, Step>()
  for (const line of content.split('\n')) {
    if (!line.includes('function_call') && !line.includes('custom_tool_call')) continue
    let j: { timestamp?: string; payload?: Record<string, unknown> }
    try {
      j = JSON.parse(line)
    } catch {
      continue
    }
    const p = j.payload ?? {}
    const at = Date.parse(j.timestamp ?? '') || 0
    if (p.type === 'function_call' || p.type === 'custom_tool_call') {
      let cmd = ''
      try {
        const a = typeof p.arguments === 'string' ? JSON.parse(p.arguments) : {}
        cmd = typeof a.cmd === 'string' ? a.cmd : Array.isArray(a.command) ? String(a.command[a.command.length - 1]) : ''
      } catch {
        /* not JSON */
      }
      const step: Step = cmd
        ? { kind: 'bash', raw: rel(cmd), ok: true, rejected: false, outTokens: 0, ms: 0, at }
        : { kind: p.name === 'apply_patch' ? 'edit' : 'other', raw: String(p.name), ok: true, rejected: false, outTokens: 0, ms: 0, at }
      steps.push(step)
      pending.set(String(p.call_id), step)
    } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
      const step = pending.get(String(p.call_id))
      if (!step) continue
      pending.delete(String(p.call_id))
      const out = typeof p.output === 'string' ? p.output : JSON.stringify(p.output ?? '')
      const counted = /Original token count: (\d+)/.exec(out)?.[1]
      const code = /(?:exited with code|Exit code:|"exit_code":)\s*(-?\d+)/.exec(out)?.[1]
      step.outTokens = counted ? Number(counted) : tokens(out)
      step.ms = Math.max(0, at - step.at)
      step.rejected = REJECTED.test(out.slice(0, 300))
      step.ok = !step.rejected && (code === undefined || code === '0')
    }
  }
  return steps
}

/** Parsed files, kept while their size and time are unchanged: a rescan reads only what grew. */
const cache = new Map<string, { key: string; steps: Step[] }>()

export function readSteps(file: string, worktree: string, agent: 'claude' | 'codex'): Step[] {
  // One open handle for the check and the read, so the file measured is the file read.
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch {
    return []
  }
  let key: string
  let content: string
  try {
    const st = fstatSync(fd)
    key = `${st.size}:${st.mtimeMs}`
    const hit = cache.get(file)
    if (hit?.key === key) return hit.steps
    content = readFileSync(fd, 'utf8')
  } finally {
    closeSync(fd)
  }
  const steps = agent === 'claude' ? parseClaude(content, worktree) : parseCodex(content, worktree)
  cache.set(file, { key, steps })
  return steps
}
