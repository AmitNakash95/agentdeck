import type { BackendKind, Decision, Learning, Presence, WorkReport, LessonDetails } from '../../shared/types'

/**
 * Team storage. Every backend stores the same two things:
 * - learnings: append-only notes per repo, so two people saving at once never conflict;
 * - presence: one row per running session, refreshed every few seconds; stale rows are ignored.
 */
export interface TeamBackend {
  readonly kind: BackendKind
  /**
   * true: the backend writes the history of lessons itself, from who is signed in (a team server), so the app only adds
   * project decisions. Elsewhere the app writes every entry.
   */
  readonly auditsLessons?: boolean
  /** Throws with a readable reason when the backend cannot be reached or rejects the credentials. */
  check(): Promise<void>
  /** 'all': every lesson in the team, on any project. */
  listLearnings(repo: string | 'all'): Promise<Learning[]>
  /**
   * replace: overwrite a lesson with the same id (restoring a backup); otherwise an existing id is left alone.
   * A team server may decline a suggestion (a person rejected the same text, it is saved already, the agent used up its
   * suggestions) and says so; nothing is stored then.
   */
  addLearning(learning: Learning, replace?: boolean): Promise<AddResult | void>
  /** Approves a suggested lesson (with its text as edited), or rejects it; rejecting an approved lesson removes it from sessions. `read` and `readDetails`: the text and details the person approved, for a server to compare. */
  decideLearning(id: string, action: 'approve' | 'reject', text?: string, details?: LessonDetails, read?: string, readDetails?: LessonDetails): Promise<{ waiting?: boolean } | void>
  /** Erases a lesson's or a history entry's words for good (a team server's admin). */
  erase?(kind: 'lesson' | 'history', id: string): Promise<void>
  /** The decision history: append-only, per project or 'all'. since: only entries at or after this time. */
  listDecisions(repo: string | 'all', since?: string): Promise<Decision[]>
  /** Adds one entry to the history. An id that exists is left alone; entries are never changed or removed. */
  addDecision(decision: Decision): Promise<void>
  /** Who holds which ticket. mine is left out where the backend cannot tell who asks (Supabase: one shared key). */
  listClaims?(): Promise<Claim[]>
  releaseClaims?(what: { ticket?: string; session?: string }): Promise<void>
  /** The team board (team servers): what ticket sessions did, and a one-time code that signs a browser in. */
  reportWork?(rows: WorkReport[]): Promise<void>
  stopSharingTokens?(): Promise<void>
  boardLink?(name: string): Promise<string>
  helpLink?(): Promise<string>
  upsertPresence(rows: Presence[]): Promise<void>
  removePresence(ids: string[]): Promise<void>
  /** repos 'all': every live session in the team, on any project. */
  listPresence(repos: string[] | 'all', since: string): Promise<Presence[]>
  /** The repositories this team accepts ('host/owner/name' or 'host/owner/*'); empty: any. Team servers only. */
  listRepoRules?(): Promise<string[]>
  addRepoRule?(pattern: string): Promise<string[]>
  removeRepoRule?(pattern: string): Promise<string[]>
  /** true: the last request got no answer in time, so the next one may well hang too. */
  readonly silent?: boolean
  /** Whether the server answers anything at all, asked briefly. */
  alive?(): Promise<boolean>
  /** Releases what the backend holds open (an SSH tunnel). */
  close?(): void
}

export interface Claim {
  ticket: string
  user: string
  mine?: boolean
}

export interface AddResult {
  skipped?: 'rejected' | 'duplicate' | 'limit'
  /** Stored, but no session reads it until somebody else approves it (the team asks for a second person). */
  waiting?: boolean
}

/** Presence older than this is treated as gone (the app crashed or the laptop slept). */
export const PRESENCE_TTL_MS = 60_000

/**
 * A server or Supabase table set up before Ollama or Atomic Chat refuses them, and with them the whole batch. Both run
 * Claude Code, so an older one is told that.
 */
const local = (r: { agent?: string }) => r.agent === 'ollama' || r.agent === 'atomic'

export async function acceptingOllama<T extends { agent?: string }, R>(rows: T[], send: (rows: T[]) => Promise<R>): Promise<R> {
  try {
    return await send(rows)
  } catch (e) {
    if (!/invalid agent|agent_check/.test((e as Error).message) || !rows.some(local)) throw e
    return send(rows.map((r) => (local(r) ? { ...r, agent: 'claude' } : r)))
  }
}

/**
 * Whether the server will never take this content, however often it is sent. A server or Supabase schema that is only out
 * of date is not that: it takes the same content after its update.
 */
export function refusedForGood(e: unknown): boolean {
  const { status, message } = e as Error & { status?: number }
  return (status === 400 || status === 413 || status === 422) && !/PGRST20\d|invalid agent|agent_check/.test(message)
}

/** A refusal in the server's own words, without the address and status in front, for a person to read. */
export function plainly(e: unknown): Error {
  const error = e as Error
  const said = error.message.replace(/^\S+ answered \d{3}: /, '')
  // Supabase answers with JSON of its own.
  error.message = /"message":"((?:[^"\\]|\\.)*)"/.exec(said)?.[1] ?? said
  return error
}

const forbidden = (e: unknown, words: RegExp) => (e as { status?: number }).status === 403 && words.test((e as Error).message)

/** The person's groups do not include the repository (server/repos.mjs, notYours). */
export const notYourRepo = (e: unknown) => forbidden(e, /you have no access to /)

/** The team takes nothing about this repository from this person: its admin's list, or the person's groups. */
export const closedRepo = (e: unknown) => notYourRepo(e) || forbidden(e, /accepts only the repositories/)

/** The host in an address, or a plain word on an address that is none. */
export function hostIn(url: string): string {
  try {
    return new URL(url).host
  } catch {
    throw new Error('That is not a web address.')
  }
}

/** Why nothing answered, for a person to act on. */
export function unreachable(url: string, e: Error): Error {
  const cause = (e.cause ?? {}) as { message?: string; code?: string }
  const why = /redirect/i.test(cause.message ?? '')
    ? 'It redirects to another address, which AgentDeck does not follow. Use the server’s final address.'
    : /CERT|SSL|TLS|SELF_SIGNED/.test(cause.code ?? '')
      ? `Its certificate is not accepted (${cause.code}).`
      : e.name === 'TimeoutError'
        ? 'It did not answer in time.'
        : 'Check the address and that the server is running.'
  return Object.assign(new Error(`Cannot reach ${hostIn(url)}. ${why}`), e.name === 'TimeoutError' ? { timedOut: true } : {})
}

export async function http<T>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const host = hostIn(url)
  // No redirects: the request carries the team's key and what you save, and both stay with the address you joined.
  const res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(init.timeoutMs ?? 8000) }).catch((e: Error) => {
    throw unreachable(url, e)
  })
  const text = await res.text()
  if (!res.ok) {
    // A refusal the server explains (a repository the team does not accept) is shown as it is.
    let said = ''
    try {
      said = String((JSON.parse(text) as { error?: unknown }).error ?? '')
    } catch {
      /* not JSON */
    }
    const refused = res.status === 401 || (res.status === 403 && !said)
    throw Object.assign(new Error(refused ? `${host} did not accept this token.` : `${host} answered ${res.status}: ${(said || text).slice(0, 300)}`), { status: res.status })
  }
  return (text ? JSON.parse(text) : undefined) as T
}
