import { AGENTS, type AgentTally, type Decision, type DecisionKind, type Learning, type LessonDetails } from './types'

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

/** The same text, ignoring case and spacing: how an edit is told from a plain approval. */
export const normText = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase()

const wordsOf = (s: string): string[] => (s.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((w) => !['a', 'an', 'the'].includes(w))
/** A word whose presence changes what a lesson says: a text that leaves one out is not the same lesson. */
const CHANGES_MEANING = /\d|^(not|no|never|without|only|except|dont|don|doesn|isn|cannot|can|t|לא|אל|בלי|רק)$/

/**
 * Whether a new lesson says nothing an existing one does not: the same words in the same order, ignoring case,
 * punctuation and articles, or all of them but a few that do not change the meaning. Deliberately strict, since what
 * matches is dropped without a person seeing it. server/review.mjs has the same rule.
 */
export function sameLesson(candidate: string, existing: string): boolean {
  const a = wordsOf(candidate)
  const b = wordsOf(existing)
  if (!a.length || !b.length) return normText(candidate) === normText(existing)
  if (a.length < 8 ? a.length !== b.length : a.length < b.length * 0.9) return false
  let i = 0
  const left: string[] = []
  for (const w of b) {
    if (w === a[i]) i++
    else left.push(w)
  }
  return i === a.length && !left.some((w) => CHANGES_MEANING.test(w))
}

const COMMON = new Set('a an the is are was be been to of in on at and or for it its that this with by as so when then than from if can do does not no never only one use before after into'.split(' '))
const topicOf = (s: string): Set<string> =>
  new Set((s.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((w) => w.length > 1 && !COMMON.has(w)).map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)))

/**
 * For each waiting lesson, the lesson of the same project that looks most like it, if any looks close: shared words,
 * rare ones counting more. Only a hint for the person reviewing; nothing is dropped or merged on it.
 */
export function similarLessons<T extends { id: string; repo: string; text: string }>(waiting: T[], others: T[]): Map<string, T> {
  const out = new Map<string, T>()
  const all = [...new Map([...waiting, ...others].map((l) => [l.id, l])).values()]
  for (const repo of new Set(waiting.map((l) => l.repo))) {
    const lessons = all.filter((l) => l.repo === repo).map((l) => ({ l, words: topicOf(l.text) }))
    const seen = new Map<string, number>()
    for (const x of lessons) for (const w of x.words) seen.set(w, (seen.get(w) ?? 0) + 1)
    const weight = (w: string) => Math.log(1 + lessons.length / seen.get(w)!) ** 2
    const size = (words: Iterable<string>) => [...words].reduce((n, w) => n + weight(w), 0)
    const sized = lessons.map((x) => ({ ...x, size: size(x.words) }))
    const open = new Set(waiting.map((l) => l.id))
    for (const x of sized) {
      if (!open.has(x.l.id)) continue
      let best = 0.23
      for (const y of sized) {
        if (y === x) continue
        const shared = [...x.words].filter((w) => y.words.has(w))
        if (shared.length < 5) continue
        const score = size(shared) / Math.sqrt(x.size * y.size)
        if (score >= best) {
          best = score
          out.set(x.l.id, y.l)
        }
      }
    }
  }
  return out
}

export type Verdict = 'ok' | 'rejected' | 'duplicate'

/**
 * Whether a lesson an agent wants to suggest is taken. A person already rejected or removed the same lesson: not again.
 * It is already saved or waiting: once is enough. There is no limit on how many an agent suggests.
 * existing: the project's lessons, every status.
 */
export function suggestionVerdict(candidate: { repo: string; text: string }, existing: Learning[]): Verdict {
  const same = existing.filter((l) => l.repo === candidate.repo && sameLesson(candidate.text, l.text))
  if (same.some((l) => l.status === 'rejected')) return 'rejected'
  return same.length ? 'duplicate' : 'ok'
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

/**
 * A person's details for a lesson, tidied, with the blank ones left out; throws naming the field that cannot be kept.
 * server/lessons.mjs has the same rules.
 */
export function cleanDetails(d: LessonDetails): LessonDetails {
  const bad = (what: string): never => {
    throw new Error(what)
  }
  const list = (v: string[] | undefined, what: string, max: number, long: number): string[] | undefined => {
    const items = [...new Set((v ?? []).map((x) => x.trim()).filter(Boolean))]
    if (items.length > max || items.some((x) => x.length > long)) bad(`${what}: at most ${max}, ${long} characters each`)
    return items.length ? items : undefined
  }
  const title = d.title?.trim()
  if (title && title.length > 120) bad('The title is longer than 120 characters')
  const source = d.source?.trim()
  if (source && !/^https:\/\/[^\s]{1,490}$/.test(source)) bad('The source has to be an https address')
  const commit = d.commit?.trim().toLowerCase()
  if (commit && !/^[0-9a-f]{7,40}$/.test(commit)) bad('The commit is 7 to 40 letters and digits from 0-9 and a-f')
  const checkedOn = d.checkedOn?.trim()
  if (checkedOn && !(/^\d{4}-\d{2}-\d{2}$/.test(checkedOn) && Date.parse(checkedOn) <= Date.now() + 86_400_000)) bad('The checked date is a day that has passed, as YYYY-MM-DD')
  const repos = list(d.repos, 'Other repositories', 20, 200)?.map((r) => r.toLowerCase())
  const topics = list(d.topics, 'Topics', 10, 60)
  const all = { title, source, commit, checkedOn, repos, topics }
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v)) as LessonDetails
}

/** The details of a lesson that has some, and nothing else of it. */
export const detailsOf = ({ title, source, commit, checkedOn, repos, topics }: Learning): LessonDetails =>
  Object.fromEntries(Object.entries({ title, source, commit, checkedOn, repos, topics }).filter(([, v]) => v !== undefined)) as LessonDetails
