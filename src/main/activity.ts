import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { ActivityEvent, Learning, Presence, Session } from '../shared/types'

/**
 * The team activity feed: who started or finished what, new lessons, skills and tools the admin approved, pull
 * requests merged, sessions resolved. Built on this computer from what the team server already shares (presence,
 * lessons, skills, tools) and from your own sessions; nothing extra is sent anywhere. The first look sets a baseline,
 * so opening the app does not fill the feed with old news.
 */

export interface Snapshot {
  presence: Presence[]
  lessons: (Learning & { teamId: string })[]
  shared: { teamId: string; kind: 'skill' | 'tool'; id: string; name: string; author: string; repo?: string }[]
  mine: Session[]
}

const project = (repo: string) => repo.split('/').pop() ?? repo
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** What changed between two looks at the team. */
export function diffActivity(prev: Snapshot | null, next: Snapshot, me: (teamId: string) => string, teamOf: (s: Session) => string, now = Date.now()): ActivityEvent[] {
  if (!prev) return []
  const out: ActivityEvent[] = []
  const at = new Date(now).toISOString()
  const ev = (e: Omit<ActivityEvent, 'at'>) => out.push({ ...e, at })
  const who = (p: Presence) => (p.machine.startsWith('remote') ? `${p.user} (remote agent)` : p.user)

  const before = new Map(prev.presence.map((p) => [`${p.teamId}:${p.id}`, p]))
  const after = new Map(next.presence.map((p) => [`${p.teamId}:${p.id}`, p]))
  for (const [k, p] of after) {
    if (!before.has(k)) ev({ id: `start:${k}`, teamId: p.teamId ?? '', kind: 'started', who: who(p), project: project(p.repo), text: clip(p.title, 100) })
  }
  for (const [k, p] of before) {
    const n = after.get(k)
    if (!n || (n.status === 'exited' && p.status !== 'exited'))
      ev({ id: `end:${k}:${p.updatedAt}`, teamId: p.teamId ?? '', kind: 'finished', who: who(p), project: project(p.repo), text: clip(p.title, 100) })
  }

  const seen = new Set(prev.lessons.map((l) => `${l.teamId}:${l.id}`))
  for (const l of next.lessons) {
    if (seen.has(`${l.teamId}:${l.id}`)) continue
    ev({ id: `lesson:${l.teamId}:${l.id}`, teamId: l.teamId, kind: 'lesson', who: l.author === me(l.teamId) ? 'You' : l.author, project: project(l.repo), text: clip(l.text, 140) })
  }

  const had = new Set(prev.shared.map((s) => `${s.teamId}:${s.kind}:${s.id}`))
  for (const s of next.shared) {
    if (had.has(`${s.teamId}:${s.kind}:${s.id}`)) continue
    ev({ id: `${s.kind}:${s.teamId}:${s.id}`, teamId: s.teamId, kind: s.kind, who: s.author, project: s.repo ? project(s.repo) : '', text: `${s.kind === 'skill' ? 'Skill' : 'Tool'} ${s.name} is approved for the team` })
  }

  const old = new Map(prev.mine.map((s) => [s.id, s]))
  for (const s of next.mine) {
    const o = old.get(s.id)
    const base = { teamId: teamOf(s), who: 'You', project: project(s.repoKey) }
    if (!o) ev({ ...base, id: `start:me:${s.id}`, kind: 'started', text: clip(s.title, 100) })
    else {
      const pr = s.branchState?.pr
      if (pr && pr.state === 'merged' && o.branchState?.pr?.state !== 'merged') ev({ ...base, id: `merged:${s.id}:${pr.number}`, kind: 'merged', text: `#${pr.number} ${clip(pr.title, 90)}`, url: pr.url })
      else if (pr && !o.branchState?.pr) ev({ ...base, id: `pr:${s.id}:${pr.number}`, kind: 'pr', text: `#${pr.number} ${clip(pr.title, 90)}`, url: pr.url })
      if (s.resolved && !o.resolved) ev({ ...base, id: `resolved:${s.id}:${now}`, kind: 'resolved', text: clip(s.title, 100) })
    }
  }
  return out
}

/** The feed on disk: newest first, deduplicated, the last 300 events. */
export class ActivityLog {
  private events: ActivityEvent[]

  constructor(private file: string) {
    try {
      this.events = (JSON.parse(readFileSync(file, 'utf8')) as ActivityEvent[]).filter((e) => e && typeof e.id === 'string')
    } catch {
      this.events = []
    }
  }

  add(fresh: ActivityEvent[]): boolean {
    const ids = new Set(this.events.map((e) => e.id))
    const added = fresh.filter((e) => !ids.has(e.id))
    if (!added.length) return false
    this.events = [...added.reverse(), ...this.events].slice(0, 300)
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.events), { mode: 0o600 })
    renameSync(tmp, this.file)
    return true
  }

  list(teamId?: string): ActivityEvent[] {
    return teamId ? this.events.filter((e) => e.teamId === teamId) : this.events
  }
}
