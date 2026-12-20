import type { BackendKind, Learning, Presence } from '../../shared/types'

/**
 * Team storage. Every backend stores the same two things:
 * - learnings: append-only notes per repo, so two people saving at once never conflict;
 * - presence: one row per running session, refreshed every few seconds; stale rows are ignored.
 */
export interface TeamBackend {
  readonly kind: BackendKind
  /** Throws with a readable reason when the backend cannot be reached or rejects the credentials. */
  check(): Promise<void>
  /** 'all': every lesson in the team, on any project. */
  listLearnings(repo: string | 'all'): Promise<Learning[]>
  /** replace: overwrite a lesson with the same id (restoring a backup); otherwise an existing id is left alone. */
  addLearning(learning: Learning, replace?: boolean): Promise<void>
  upsertPresence(rows: Presence[]): Promise<void>
  removePresence(ids: string[]): Promise<void>
  /** repos 'all': every live session in the team, on any project. */
  listPresence(repos: string[] | 'all', since: string): Promise<Presence[]>
  /** Releases what the backend holds open (an SSH tunnel). */
  close?(): void
}

/** Presence older than this is treated as gone (the app crashed or the laptop slept). */
export const PRESENCE_TTL_MS = 60_000

export async function http<T>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeoutMs ?? 8000) }).catch((e: Error) => {
    throw new Error(`Cannot reach ${new URL(url).host}: ${e.message}`)
  })
  const text = await res.text()
  if (!res.ok) {
    const reason = res.status === 401 || res.status === 403 ? 'the token was rejected' : text.slice(0, 200)
    throw new Error(`${new URL(url).host} answered ${res.status}: ${reason}`)
  }
  return (text ? JSON.parse(text) : undefined) as T
}
