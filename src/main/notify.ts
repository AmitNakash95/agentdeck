import type { AppCommand, Learning, Presence, Session, Settings } from '../shared/types'

export type NoteKind = 'waiting' | 'done' | 'team' | 'lesson' | 'tool'

export interface Note {
  kind: NoteKind
  title: string
  body: string
  /** What a click on the notification opens. */
  command: AppCommand
}

/** Which setting turns each kind on. */
export const NOTE_SETTING: Record<NoteKind, keyof Settings> = {
  waiting: 'notifyWaiting',
  done: 'notifyDone',
  team: 'notifyTeam',
  lesson: 'notifyLessons',
  tool: 'notifyTools'
}

/** New team-tool suggestions, folded into one note. */
export function toolNote(fresh: { title: string; repoName: string }[]): Note | null {
  if (!fresh.length) return null
  return fresh.length === 1
    ? { kind: 'tool', title: `Tool idea for ${fresh[0].repoName}`, body: fresh[0].title.replace(/`/g, ''), command: { type: 'tools' } }
    : { kind: 'tool', title: `${fresh.length} tool ideas from your agents' work`, body: 'Open Tools to see them.', command: { type: 'tools' } }
}

const project = (repoKey: string) => repoKey.split('/').pop() ?? repoKey
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** A session of yours needs you or has ended. */
export function sessionNote(s: Session, why: 'waiting' | 'exited'): Note {
  return why === 'waiting'
    ? { kind: 'waiting', title: s.title, body: `Waiting for you · ${project(s.repoKey)}`, command: { type: 'open-session', id: s.id } }
    : { kind: 'done', title: s.title, body: `Finished · ${project(s.repoKey)}. Review its changes.`, command: { type: 'open-session', id: s.id } }
}

/**
 * Turns team snapshots into notifications for what is new since the last one: a teammate (or remote agent) starting
 * on a project where you have a live session, and a teammate's new lesson on one of your projects. The first
 * snapshot only sets the baseline, so opening the app never floods you with old news.
 */
export class TeamWatch {
  private seenSessions = new Set<string>()
  private seenLessons = new Set<string>()
  private primed = false

  /**
   * @param mine your sessions
   * @param teammates live sessions of others, tagged with their team
   * @param lessons recent lessons on your projects, tagged with their team
   * @param me your name in a team (lessons you saved yourself are not news)
   * @param teamOf the team a session of yours shares with
   */
  diff(
    mine: Session[],
    teammates: Presence[],
    lessons: (Learning & { teamId: string })[],
    me: (teamId: string) => string,
    teamOf: (s: Session) => string
  ): Note[] {
    const notes: Note[] = []
    const live = mine.filter((s) => s.status !== 'exited')
    for (const p of teammates) {
      const key = `${p.teamId}:${p.id}`
      if (this.seenSessions.has(key)) continue
      this.seenSessions.add(key)
      if (!this.primed) continue
      const overlap = live.filter((s) => s.repoKey === p.repo && teamOf(s) === p.teamId)
      if (!overlap.length) continue
      const who = p.machine.startsWith('remote') ? `${p.user} (remote agent)` : p.user
      notes.push({
        kind: 'team',
        title: `${who} started on ${project(p.repo)}`,
        body: `“${clip(p.title, 80)}”. You have ${overlap.length === 1 ? `“${clip(overlap[0].title, 60)}”` : `${overlap.length} sessions`} there.`,
        command: { type: 'overview' }
      })
    }
    for (const l of lessons) {
      const key = `${l.teamId}:${l.id}`
      if (this.seenLessons.has(key)) continue
      this.seenLessons.add(key)
      if (!this.primed || l.author === me(l.teamId)) continue
      notes.push({ kind: 'lesson', title: `New lesson on ${project(l.repo)}`, body: `${l.author} saved one. Open the Overview to read it.`, command: { type: 'overview' } })
    }
    this.primed = true
    // Several at once read better as one.
    if (notes.length > 3) {
      return [{ kind: notes[0].kind, title: `${notes.length} updates from your team`, body: notes.map((n) => n.title).join(' · '), command: { type: 'overview' } }]
    }
    return notes
  }
}
