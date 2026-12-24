import { isAsked, type TeamQueues } from '../shared/sharedqueue'
import type { AppCommand, BranchState, Learning, Presence, Session, Settings } from '../shared/types'

export type NoteKind = 'waiting' | 'done' | 'invite' | 'team' | 'lesson' | 'tool' | 'pr' | 'update'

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
  invite: 'notifyTeam',
  team: 'notifyTeam',
  lesson: 'notifyLessons',
  tool: 'notifyTools',
  pr: 'notifyDone',
  update: 'checkUpdates'
}

/** New team-tool suggestions, folded into one note. */
export function toolNote(fresh: { title: string; repoName: string }[]): Note | null {
  if (!fresh.length) return null
  return fresh.length === 1
    ? { kind: 'tool', title: `Tool idea for ${fresh[0].repoName}`, body: fresh[0].title.replace(/`/g, ''), command: { type: 'tools' } }
    : { kind: 'tool', title: `${fresh.length} tool ideas from your agents' work`, body: 'Open Tools to see them.', command: { type: 'tools' } }
}

/**
 * Work plans waiting for your answer that were not announced yet in this run of the app, so one you missed while it
 * was closed is announced when it opens. A plan you approved and that changed since is announced again.
 */
export function inviteNotes(teams: TeamQueues[], seen: Set<string>): Note[] {
  return teams.flatMap((t) =>
    t.queues.flatMap((q): Note[] => {
      const id = `${t.teamId}/${q.id}`
      const key = `${id}:${q.mine}`
      if (!isAsked(q, t.me) || seen.has(key)) return []
      seen.add(key)
      const from = t.people.find((p) => p.id === q.owner)?.name ?? 'A teammate'
      const title = q.mine === 'changed' ? `${from} changed “${clip(q.name, 60)}”` : `${from} invited you to “${clip(q.name, 60)}”`
      return [{ kind: 'invite', title, body: `${project(q.repo)} · ${t.teamName}. Nothing runs until you approve.`, command: { type: 'open-plan', key: id } }]
    })
  )
}

const project = (repoKey: string) => repoKey.split('/').pop() ?? repoKey
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** A pull request of a session changed in a way that needs you: merged, checks failed, conflicts, changes requested. */
export function prNote(s: Session, prev: BranchState | undefined, now: BranchState): Note | null {
  const p = now.pr
  if (!p || !prev) return null // the first read is a baseline, not news
  const was = prev.pr
  const open = { type: 'open-session', id: s.id } as const
  if (p.state === 'merged' && was?.state !== 'merged') return { kind: 'pr', title: `#${p.number} merged`, body: `${clip(p.title, 80)} · archive the session when you like.`, command: open }
  if (p.checks === 'fail' && was?.checks !== 'fail') return { kind: 'pr', title: `Checks failed on #${p.number}`, body: `${s.title} · the agent can fix them.`, command: open }
  if (p.conflicts && !was?.conflicts) return { kind: 'pr', title: `#${p.number} has conflicts`, body: `${s.title} · with ${p.base}.`, command: open }
  if (p.review === 'changes' && was?.review !== 'changes') return { kind: 'pr', title: `Changes requested on #${p.number}`, body: s.title, command: open }
  if (p.review === 'approved' && was?.review !== 'approved') return { kind: 'pr', title: `#${p.number} approved`, body: s.title, command: open }
  return null
}

/** A session of yours needs you or has ended. */
export function sessionNote(s: Session, why: 'waiting' | 'exited'): Note {
  if (why === 'waiting' && s.attention === 'done')
    return { kind: 'done', title: s.title, body: `Done · ${project(s.repoKey)}. Review it, or mark it resolved.`, command: { type: 'open-session', id: s.id } }
  return why === 'waiting'
    ? { kind: 'waiting', title: s.title, body: `Needs you · ${project(s.repoKey)}`, command: { type: 'open-session', id: s.id } }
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
