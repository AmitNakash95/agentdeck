import type { LessonNews, Learning } from '../shared/types'

/**
 * Which approved lessons arrived since a session's agent started, per session, and whether it is safe to type to it.
 * Kept in memory: a restarted agent reads the current LEARNINGS.md, so its count starts again.
 */
export class NewsTracker {
  private state = new Map<string, { since: number; seen?: Set<string>; draft: boolean }>()

  start(sessionId: string, now = Date.now()): void {
    this.state.set(sessionId, { since: now, draft: false })
  }

  forget(sessionId: string): void {
    this.state.delete(sessionId)
  }

  /** The new ones among `lessons` (the session's team and repo, approved), oldest first. */
  update(sessionId: string, lessons: Learning[], own: { author: string; session: string }): LessonNews[] {
    const s = this.state.get(sessionId)
    // Nothing fetched (no lessons yet, or offline): leave the baseline for a fetch that has something.
    if (!s || !lessons.length) return []
    s.seen ??= new Set(lessons.filter((l) => !(Date.parse(l.createdAt) > s.since)).map((l) => l.id))
    return lessons
      .filter((l) => !s.seen!.has(l.id) && !(l.author === own.author && l.session === own.session))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((l) => ({ id: l.id, text: l.text, author: l.author }))
  }

  /** Sent to the agent, or dismissed: not news any more. */
  markSeen(sessionId: string, ids: string[]): void {
    const seen = this.state.get(sessionId)?.seen
    for (const id of ids) seen?.add(id)
  }

  /** What you type: a half-written message must not get our note appended and submitted with it. */
  typed(sessionId: string, data: string): void {
    const s = this.state.get(sessionId)
    // Arrow keys, focus reports and the like are escape sequences, not text.
    if (!s || data.startsWith('\x1b')) return
    s.draft = !/[\r\x03\x15]$/.test(data)
  }

  hasDraft(sessionId: string): boolean {
    return !!this.state.get(sessionId)?.draft
  }
}

/** One line, with no control characters: lesson text is someone else's, and it is typed into a terminal. */
const clean = (s: string): string => s.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()

/** What is typed to the agent: names the lessons and lets it read them. */
export function newsNote(news: LessonNews[]): string {
  const titles = news.slice(0, 5).map((n) => {
    const t = clean(n.text)
    return `"${t.length > 120 ? `${t.slice(0, 119)}…` : t}"`
  })
  const more = news.length > 5 ? ` and ${news.length - 5} more` : ''
  return `AgentDeck: your team added ${news.length === 1 ? 'a lesson' : `${news.length} lessons`} for this repo while you were working: ${titles.join('; ')}${more}. Read .agentdeck/LEARNINGS.md (or search with knowledge_search) and apply what fits your current task.`
}
