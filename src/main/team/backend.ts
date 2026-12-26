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
  /** Approves a suggested lesson (with its text as edited), or rejects it; rejecting an approved lesson removes it from sessions. */
  decideLearning(id: string, action: 'approve' | 'reject', text?: string, details?: LessonDetails): Promise<void>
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
  upsertPresence(rows: Presence[]): Promise<void>
  removePresence(ids: string[]): Promise<void>
  /** repos 'all': every live session in the team, on any project. */
  listPresence(repos: string[] | 'all', since: string): Promise<Presence[]>
  /** The repositories this team accepts ('host/owner/name' or 'host/owner/*'); empty: any. Team servers only. */
  listRepoRules?(): Promise<string[]>
  addRepoRule?(pattern: string): Promise<string[]>
  removeRepoRule?(pattern: string): Promise<string[]>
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
}

/** Presence older than this is treated as gone (the app crashed or the laptop slept). */
export const PRESENCE_TTL_MS = 60_000

export async function http<T>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeoutMs ?? 8000) }).catch((e: Error) => {
    throw new Error(`Cannot reach ${new URL(url).host}: ${e.message}`)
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
    const reason = res.status === 401 || (res.status === 403 && !said) ? 'the token was rejected' : (said || text).slice(0, 300)
    throw new Error(`${new URL(url).host} answered ${res.status}: ${reason}`)
  }
  return (text ? JSON.parse(text) : undefined) as T
}
