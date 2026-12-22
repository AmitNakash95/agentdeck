import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Overlap, TaskProposal } from '../shared/types'

/**
 * What the app and an agent's own tool server (a separate process) tell each other, as files in the team's folder:
 * the app writes each session a view of the other work on its repository; the server drops proposed tasks in an inbox.
 */
export interface HistoryEntry {
  sessionId: string
  repo: string
  title: string
  branch: string
  agent: string
  report: string
  files: string[]
  at: number
}

export interface SessionView {
  others: { title: string; branch: string; files: string[]; shared: string[] }[]
  history: HistoryEntry[]
}

export const PROPOSAL_LIMITS = { tasks: 10, title: 120, prompt: 4000 }

const safe = (id: string) => id.replace(/[^\w-]/g, '')
const viewFile = (teamDir: string, sessionId: string) => join(teamDir, 'parallel', `${safe(sessionId)}.json`)

function writeJson(dir: string, name: string, value: unknown): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = join(dir, `.${name}.tmp`)
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 })
  renameSync(tmp, join(dir, name))
}

export const writeView = (teamDir: string, sessionId: string, view: SessionView) => writeJson(join(teamDir, 'parallel'), `${safe(sessionId)}.json`, view)

export function readView(teamDir: string, sessionId: string): SessionView {
  try {
    return JSON.parse(readFileSync(viewFile(teamDir, sessionId), 'utf8')) as SessionView
  } catch {
    return { others: [], history: [] }
  }
}

/** Which of my files each other session on the same repository also changed. */
export function overlapsOf(mine: string[], others: { sessionId: string; title: string; files: string[] }[]): Overlap[] {
  const set = new Set(mine)
  return others.map((o) => ({ sessionId: o.sessionId, title: o.title, files: o.files.filter((f) => set.has(f)) })).filter((o) => o.files.length)
}

export function searchHistory(history: HistoryEntry[], query: string): HistoryEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return history
    .map((h) => {
      const text = `${h.title} ${h.branch} ${h.report} ${h.files.join(' ')}`.toLowerCase()
      return { h, hits: words.filter((w) => text.includes(w)).length }
    })
    .filter((x) => !words.length || x.hits)
    .sort((a, b) => b.hits - a.hits || b.h.at - a.h.at)
    .slice(0, 8)
    .map((x) => x.h)
}

/** Keeps only well-formed tasks, within the limits. */
export function cleanProposals(raw: unknown): TaskProposal[] {
  return (Array.isArray(raw) ? raw : [])
    .map((t) => ({ title: String(t?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, PROPOSAL_LIMITS.title), prompt: String(t?.prompt ?? '').trim().slice(0, PROPOSAL_LIMITS.prompt) }))
    .filter((t) => t.title && t.prompt)
    .slice(0, PROPOSAL_LIMITS.tasks)
}

export function propose(teamDir: string, sessionId: string, tasks: TaskProposal[]): void {
  writeJson(join(teamDir, 'inbox'), `${safe(sessionId)}-${Date.now()}.json`, { sessionId, tasks })
}

/** Takes everything proposed since last time. */
export function drainInbox(teamDir: string): { sessionId: string; tasks: TaskProposal[] }[] {
  const dir = join(teamDir, 'inbox')
  let names: string[] = []
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json') && !n.startsWith('.'))
  } catch {
    return []
  }
  return names.flatMap((n) => {
    try {
      const data = JSON.parse(readFileSync(join(dir, n), 'utf8')) as { sessionId?: unknown; tasks?: unknown }
      return [{ sessionId: String(data.sessionId), tasks: cleanProposals(data.tasks) }]
    } catch {
      return []
    } finally {
      rmSync(join(dir, n), { force: true })
    }
  })
}
