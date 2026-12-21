import { AGENTS, type AgentTally, type Decision, type DecisionKind, type Learning } from './types'

/**
 * Suggested lessons and the decision history.
 *
 * A lesson an AI agent writes is saved as 'suggested': kept and visible, but not read by any session until a person
 * approves it. A lesson a person saves is approved at once. No status means approved, so lessons saved before this existed,
 * and teams on an older server, keep working. Every change is also written to an append-only history per project.
 */

/** A lesson sessions may read: nothing is waiting on it, and nobody rejected or removed it. */
export const isApproved = (l: { status?: string }): boolean => !l.status

export const approvedOnly = <T extends { status?: string }>(lessons: T[]): T[] => lessons.filter(isApproved)

/** Per agent session, and per agent a day (a rolling 24 hours): suggestions beyond these wait until the window passes. */
export const SUGGESTION_LIMITS = { perSession: 5, perDay: 20, windowMs: 24 * 3_600_000 }

/** The same text, ignoring case and spacing: how "suggested again" is recognised. */
export const normText = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase()

export type Verdict = 'ok' | 'rejected' | 'duplicate' | 'limit'

/**
 * Whether a lesson an agent wants to suggest is taken. A person already rejected or removed the same text: not again.
 * The same text is already saved or waiting: once is enough. An agent session has used up its suggestions: they wait.
 * existing: the project's lessons, every status. decisions: the history from the last day on, at least.
 */
export function suggestionVerdict(
  candidate: { repo: string; text: string; author: string; agent: string; session: string },
  existing: Learning[],
  decisions: Decision[],
  now = Date.now()
): Verdict {
  const text = normText(candidate.text)
  const same = existing.filter((l) => l.repo === candidate.repo && normText(l.text) === text)
  if (same.some((l) => l.status === 'rejected')) return 'rejected'
  if (same.length) return 'duplicate'
  const recent = decisions.filter((d) => d.kind === 'suggested' && d.actor === candidate.author && now - Date.parse(d.at) < SUGGESTION_LIMITS.windowMs)
  if (recent.filter((d) => d.session === candidate.session).length >= SUGGESTION_LIMITS.perSession) return 'limit'
  if (recent.filter((d) => d.agent === candidate.agent).length >= SUGGESTION_LIMITS.perDay) return 'limit'
  return 'ok'
}

/** What a person's choice on a lesson is called in the history. */
export function decisionKind(before: Learning, action: 'approve' | 'reject', text?: string): DecisionKind {
  if (action === 'reject') return before.status ? 'rejected' : 'removed'
  return text !== undefined && normText(text) !== normText(before.text) ? 'edited' : 'approved'
}

/** One history entry about a lesson. */
export function lessonEvent(
  kind: DecisionKind,
  lesson: Learning,
  who: { actor: string; by: 'person' | 'agent' },
  extra: { before?: string; text?: string } = {}
): Decision {
  return {
    id: crypto.randomUUID(),
    repo: lesson.repo,
    kind,
    subject: lesson.id,
    text: extra.text ?? lesson.text,
    ...(extra.before !== undefined ? { before: extra.before } : {}),
    actor: who.actor,
    by: who.by,
    agent: lesson.agent,
    ...(lesson.session ? { session: lesson.session } : {}),
    at: new Date().toISOString()
  }
}

export const agentLabel = (agent: string | undefined): string => (agent && agent in AGENTS ? AGENTS[agent as keyof typeof AGENTS].label : agent === 'mcp' ? 'Remote agent (MCP)' : agent || 'Agent')

/**
 * What each agent suggested and what became of it, from the history; pending counts what waits now. Lessons a person
 * saved (kind 'saved') and project decisions are not suggestions and are left out.
 */
export function tally(decisions: Decision[], lessons: Learning[]): AgentTally[] {
  const by = new Map<string, AgentTally>()
  const row = (agent: string | undefined) => {
    const key = agentLabel(agent)
    let r = by.get(key)
    if (!r) by.set(key, (r = { agent: key, suggested: 0, approved: 0, edited: 0, rejected: 0, pending: 0 }))
    return r
  }
  for (const d of decisions) {
    if (d.kind === 'suggested') row(d.agent).suggested++
    else if (d.kind === 'approved') row(d.agent).approved++
    else if (d.kind === 'edited') {
      row(d.agent).approved++
      row(d.agent).edited++
    } else if (d.kind === 'rejected') row(d.agent).rejected++
  }
  for (const l of lessons) if (l.status === 'suggested') row(l.agent).pending++
  return [...by.values()].sort((a, b) => b.suggested - a.suggested || a.agent.localeCompare(b.agent))
}

const KINDS = new Set<DecisionKind>(['suggested', 'saved', 'approved', 'edited', 'rejected', 'removed', 'decision'])
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g
const cut = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(CONTROL, '').slice(0, max) : '')

/** A history entry from a backup or another machine: every field checked and bounded. Null for one that cannot be kept. */
export function cleanDecision(raw: Partial<Decision> | null | undefined): Decision | null {
  if (!raw || typeof raw !== 'object') return null
  const id = typeof raw.id === 'string' && /^[\w.:-]{1,64}$/.test(raw.id) ? raw.id : ''
  const repo = cut(raw.repo, 500).replace(/\s+/g, ' ').trim()
  const subject = cut(raw.subject, 200).trim()
  const kind = raw.kind as DecisionKind
  const at = typeof raw.at === 'string' && !Number.isNaN(Date.parse(raw.at)) ? new Date(raw.at).toISOString() : ''
  if (!id || !repo || !subject || !KINDS.has(kind) || !at) return null
  const before = cut(raw.before, 4000)
  const agent = cut(raw.agent, 40).trim()
  const session = cut(raw.session, 500).replace(/\s+/g, ' ').trim()
  return {
    id,
    repo,
    kind,
    subject,
    text: cut(raw.text, 4000),
    ...(before ? { before } : {}),
    actor: cut(raw.actor, 200).replace(/\s+/g, ' ').trim() || 'unknown',
    by: raw.by === 'agent' ? 'agent' : 'person',
    ...(agent ? { agent } : {}),
    ...(session ? { session } : {}),
    at
  }
}
