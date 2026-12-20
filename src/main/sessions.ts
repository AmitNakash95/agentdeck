import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { basename, delimiter, join } from 'node:path'
import { EventEmitter } from 'node:events'
import * as pty from 'node-pty'
import { AGENTS, type Insights, type NewSessionInput, type Session } from '../shared/types'
import * as g from './git'
import { handoffPrompt, sessionRecap } from './metrics'
import { INSTALL_HINT, resolveAgent } from './agents'
import { CONTEXT, WORKTREES, contextSlug, loadSessions, saveSessions } from './store'
import { Team } from './team'
import { linkDir, shellArgs, unlinkDir, userShell } from './platform'
import type { Teams } from './team/registry'

const BACKLOG_LIMIT = 1_000_000 // characters of terminal output kept per session for replay
const QUIET_MS = 2_500 // no output for this long while alive => "waiting"

interface Live {
  proc: pty.IPty
  backlog: string
  lastOutput: number
  cols: number
  rows: number
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'session'
}

/** Shared, per-repo context that every session sees as .agentdeck/ in its worktree. */
/** One context folder per team and repo, so two teams on the same repo keep their lessons apart. */
function contextDir(teamId: string, repoKey: string): string {
  const dir = join(CONTEXT, teamId, contextSlug(repoKey))
  mkdirSync(dir, { recursive: true })
  return dir
}


export { agentCommand, hasClaudeConversation } from './commands'
import { agentCommand } from './commands'

export class SessionManager extends EventEmitter {
  private sessions: Session[] = loadSessions()
  private live = new Map<string, Live>()
  /** Messages for sessions that have no process (agent missing). */
  private notes = new Map<string, string>()
  private timer = setInterval(() => this.tick(), 1000)
  private teamTimer = setInterval(() => void this.syncTeam(), 15_000)

  /** Called when a repo's context folder is linked into a new worktree (to deliver its tools). */
  onContext?: (repoKey: string) => void

  constructor(readonly teams: Teams) {
    super()
    // Sessions saved before repo keys existed get one now.
    for (const s of this.sessions) s.repoKey ??= `local/${basename(s.repo).toLowerCase()}`
    // Sessions from before multiple teams, or whose team was left, belong to the repo's team.
    for (const s of this.sessions) if (!teams.has(s.teamId)) s.teamId = teams.teamFor(s.repoKey)
    void Promise.all(this.sessions.map(async (s) => (s.repoKey = await g.repoKey(s.repo).catch(() => s.repoKey)))).then(
      () => this.changed()
    )
  }

  /** Publishes presence and uploads queued learnings. */
  async syncTeam(): Promise<void> {
    await this.teams.flush()
    await this.teams.publish(this.sessions)
  }

  /**
   * Rewrites .agentdeck/LEARNINGS.md from a team's learnings for a repo: in its context folder and in every
   * session of that team and repo (older sessions may link an older folder). Returns the context folder's copy.
   */
  async refreshLearnings(teamId: string, repoKey: string): Promise<string> {
    const text = Team.render(repoKey, await this.teams.get(teamId).learnings(repoKey))
    const file = join(contextDir(teamId, repoKey), 'LEARNINGS.md')
    const targets = new Set([file])
    for (const s of this.sessions) {
      if (s.repoKey === repoKey && this.teams.get(s.teamId).id === teamId && existsSync(join(s.worktree, '.agentdeck')))
        targets.add(join(realpathSync(join(s.worktree, '.agentdeck')), 'LEARNINGS.md'))
    }
    for (const f of targets) {
      // Keep notes written by hand before learnings were managed here.
      let current: string | null = null
      try {
        current = readFileSync(f, 'utf8')
      } catch {
        /* none yet */
      }
      if (current !== null && !current.includes(Team.MARKER)) writeFileSync(f.replace(/\.md$/, '.old.md'), current)
      writeFileSync(f, text)
    }
    return file
  }

  /** Learnings for every team and repo that has a session, e.g. after joining a team. */
  async refreshAllLearnings(): Promise<void> {
    const pairs = new Set(this.sessions.map((s) => `${this.teams.get(s.teamId).id}\n${s.repoKey}`))
    await Promise.all([...pairs].map((p) => this.refreshLearnings(...(p.split('\n') as [string, string])).catch(() => '')))
  }

  list(): Session[] {
    return this.sessions
  }

  private get(id: string): Session {
    const s = this.sessions.find((x) => x.id === id)
    if (!s) throw new Error(`Unknown session ${id}`)
    return s
  }

  private lastStatus = new Map<string, string>()
  private changed(): void {
    for (const s of this.sessions) {
      if (this.lastStatus.get(s.id) !== s.status) {
        // Add the stretch that just ended to its state's total.
        const was = this.lastStatus.get(s.id)
        if (was && s.statusSince) {
          const t = (s.timing ??= { working: 0, waiting: 0, waits: 0 })
          const spent = Math.max(0, Date.now() - s.statusSince)
          if (was === 'running') t.working += spent
          if (was === 'waiting') t.waiting += spent
        }
        if (was && s.status === 'waiting') (s.timing ??= { working: 0, waiting: 0, waits: 0 }).waits++
        if (this.lastStatus.has(s.id) || !s.statusSince) s.statusSince = Date.now()
        this.lastStatus.set(s.id, s.status)
      }
    }
    saveSessions(this.sessions)
    this.emit('sessions', this.sessions)
    this.publishSoon()
  }

  private publishTimer: NodeJS.Timeout | undefined
  /** Status changes reach teammates within a second, batched. */
  private publishSoon(): void {
    clearTimeout(this.publishTimer)
    this.publishTimer = setTimeout(() => void this.teams.publish(this.sessions), 1000)
  }

  /** First messages for agents not yet started (a Linear ticket); used once, never saved. */
  private firstPrompt = new Map<string, string>()

  async create(input: NewSessionInput, from?: { prompt: string; ticket: NonNullable<Session['ticket']> }): Promise<Session> {
    const repo = await g.repoRoot(input.repo)
    const baseBranch = input.baseBranch || (await g.currentBranch(repo))
    const id = randomBytes(4).toString('hex')
    const title = input.title.trim().slice(0, 120)
    const name = `${slug(title) || 'session'}-${id}`
    const branch = `agent/${name}`
    const worktree = join(WORKTREES, slug(basename(repo)), name)
    await g.addWorktree(repo, worktree, branch, baseBranch)

    // Link the shared context folder into the worktree and keep it out of git.
    const key = await g.repoKey(repo)
    const teamId = this.teams.has(input.teamId) ? input.teamId! : this.teams.teamFor(key)
    this.teams.assign(key, teamId)
    await g.excludeInRepo(repo, '.agentdeck')
    linkDir(contextDir(teamId, key), join(worktree, '.agentdeck'))
    this.onContext?.(key)
    await this.refreshLearnings(teamId, key)

    const session: Session = {
      id,
      // No task given: name it for the agent; rename it any time.
      title: title || `${AGENTS[input.agent].label} session`,
      agent: input.agent,
      repo,
      branch,
      baseBranch,
      repoKey: key,
      teamId,
      worktree,
      createdAt: Date.now(),
      status: 'running',
      ...(from && { ticket: from.ticket })
    }
    if (from) this.firstPrompt.set(id, from.prompt)
    this.sessions.unshift(session)
    this.changed()
    await this.spawn(session, false)
    return session
  }

  private async spawn(session: Session, resume: boolean): Promise<void> {
    // Full terminal reset, so a restart does not draw over the previous run's screen.
    this.emit('data', session.id, '\x1bc')
    const bin = await resolveAgent(session.agent)
    if (!bin) {
      const { label, command } = AGENTS[session.agent]
      const note =
        `\x1b[33m${label} is not installed: no \`${command}\` on your PATH or in the usual install folders.\x1b[0m\r\n` +
        `Install it in a terminal, sign in once, then press Resume:\r\n\r\n  ${INSTALL_HINT[session.agent]}\r\n`
      this.notes.set(session.id, (this.notes.get(session.id) ?? '') + note)
      this.emit('data', session.id, note)
      session.status = 'exited'
      session.exitCode = 127
      this.changed()
      return
    }
    const prompt = this.firstPrompt.get(session.id)
    this.firstPrompt.delete(session.id)
    const cmd = session.agent === 'shell' ? undefined : agentCommand(session.agent, bin, resume && !!session.ran, session.worktree, prompt)
    session.ran = true
    // A login shell gives the agent the same PATH the user has in their terminal.
    const proc = pty.spawn(userShell(), shellArgs(cmd), {
      name: 'xterm-256color',
      cwd: session.worktree,
      cols: 120,
      rows: 32,
      env: {
        ...process.env,
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        AGENTDECK_SESSION: session.id,
        AGENTDECK_CONTEXT: join(session.worktree, '.agentdeck'),
        // The project's accepted tools (see .agentdeck/TOOLS.md).
        PATH: `${join(session.worktree, '.agentdeck', 'bin')}${delimiter}${process.env.PATH ?? ''}`
      } as Record<string, string>
    })
    const live: Live = { proc, backlog: '', lastOutput: Date.now(), cols: 120, rows: 32 }
    this.live.set(session.id, live)
    session.status = 'running'
    delete session.exitCode

    proc.onData((data) => {
      live.backlog = (live.backlog + data).slice(-BACKLOG_LIMIT)
      live.lastOutput = Date.now()
      if (session.status !== 'running') {
        session.status = 'running'
        this.changed()
      }
      this.emit('data', session.id, data)
    })
    proc.onExit(({ exitCode }) => {
      if (this.live.get(session.id)?.proc !== proc) return
      this.live.delete(session.id)
      session.status = 'exited'
      session.exitCode = exitCode
      const note = `\r\n\x1b[2m[process exited with code ${exitCode}]\x1b[0m\r\n`
      live.backlog += note
      this.emit('data', session.id, note)
      this.emit('attention', session, 'exited')
      this.changed()
    })
  }

  private tick(): void {
    const now = Date.now()
    for (const s of this.sessions) {
      const live = this.live.get(s.id)
      if (live && s.status === 'running' && now - live.lastOutput > QUIET_MS) {
        s.status = 'waiting'
        this.emit('attention', s, 'waiting')
        this.changed()
      }
    }
  }

  write(id: string, data: string): void {
    this.live.get(id)?.proc.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const live = this.live.get(id)
    if (!live || cols < 2 || rows < 2 || (live.cols === cols && live.rows === rows)) return
    live.cols = cols
    live.rows = rows
    live.proc.resize(cols, rows)
  }

  backlog(id: string): string {
    return this.live.get(id)?.backlog ?? this.notes.get(id) ?? ''
  }

  /** A new name for the session. Its branch and folder keep theirs. */
  rename(id: string, title: string): Session {
    const s = this.sessions.find((x) => x.id === id)
    if (!s) throw new Error('No such session')
    const t = String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
    if (!t) throw new Error('A session needs a name')
    s.title = t
    this.changed()
    return s
  }

  /**
   * Hand off: end the agent's conversation and start a fresh one in the same worktree, with a brief of the work so
   * far as its first message. Long conversations re-read their whole context on every turn; a fresh one starts small.
   */
  /** Remembers a session's pull request. */
  setPr(id: string, url: string): void {
    this.get(id).pr = url
    this.changed()
  }

  async handoff(id: string): Promise<void> {
    const s = this.get(id)
    if (s.agent !== 'claude' && s.agent !== 'codex' && s.agent !== 'gemini') throw new Error('A shell has no conversation to hand off')
    const files = await g
      .git(s.worktree, ['diff', '--name-only', `${s.baseBranch}...HEAD`])
      .then((o) => o.split('\n').filter(Boolean))
      .catch(() => [] as string[])
    const status = await g.git(s.worktree, ['status', '--porcelain']).catch(() => '')
    for (const l of status.split('\n').filter(Boolean)) {
      const f = l.slice(3).replace(/^.* -> /, '')
      if (!files.includes(f) && !f.startsWith('.agentdeck')) files.push(f)
    }
    const commits = Number((await g.git(s.worktree, ['rev-list', '--count', `${s.baseBranch}..HEAD`]).catch(() => '0')).trim()) || 0
    const prompt = handoffPrompt(s, sessionRecap(s), { commits, files, uncommitted: status.trim().length > 0 })
    this.live.get(id)?.proc.kill()
    this.live.delete(id)
    this.notes.delete(id)
    this.firstPrompt.set(id, prompt)
    s.handoffs = (s.handoffs ?? 0) + 1
    // A new conversation: not --continue / resume.
    await this.spawn(s, false)
    this.changed()
  }

  async restart(id: string): Promise<void> {
    const s = this.get(id)
    this.live.get(id)?.proc.kill()
    this.live.delete(id)
    this.notes.delete(id)
    await this.spawn(s, true)
    this.changed()
  }

  diff(id: string) {
    const s = this.get(id)
    return g.diffSinceBase(s.worktree, s.baseBranch)
  }

  commit(id: string, message: string): Promise<string> {
    return g.commitAll(this.get(id).worktree, message)
  }

  async addLearning(id: string, text: string): Promise<string> {
    const s = this.get(id)
    const team = this.teams.get(s.teamId)
    await team.addLearning({ repo: s.repoKey, text: text.trim(), session: s.title, agent: s.agent })
    return this.refreshLearnings(team.id, s.repoKey)
  }

  learnings(id: string) {
    const s = this.get(id)
    return this.teams.get(s.teamId).learnings(s.repoKey)
  }

  /** Teammates' sessions, per team, on the repos you work on with that team. */
  teamPresence() {
    return this.teams.presence()
  }

  /** Changes per session and the newest team lessons on your projects. Best effort: a broken worktree is skipped. */
  async insights(): Promise<Insights> {
    const changes: Insights['changes'] = {}
    await Promise.all(
      this.sessions.map(async (s) => {
        const st = await g.changeStats(s.worktree, s.baseBranch).catch(() => null)
        if (st) changes[s.id] = { commits: st.commits, files: st.files, added: st.added, removed: st.removed, uncommitted: st.uncommitted }
      })
    )
    return { changes, lessons: (await this.teamLessons()).slice(0, 30) }
  }

  /** The team each session shares with (a session of a team you left falls back to Personal). */
  teamOf(s: Session): string {
    return this.teams.get(s.teamId).id
  }

  /** Your name in a team, as teammates see it. */
  nameIn(teamId: string): string {
    return this.teams.get(teamId).config.user
  }

  /** Lessons on the projects you have sessions in, per team, newest first. */
  async teamLessons(): Promise<Insights['lessons']> {
    const pairs = new Map<string, { teamId: string; repo: string }>()
    for (const s of this.sessions) {
      const teamId = this.teamOf(s)
      pairs.set(`${teamId}\n${s.repoKey}`, { teamId, repo: s.repoKey })
    }
    return (
      await Promise.all([...pairs.values()].map(async (p) => (await this.teams.get(p.teamId).learnings(p.repo).catch(() => [])).map((l) => ({ ...l, teamId: p.teamId }))))
    )
      .flat()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  /** After leaving a team: its sessions keep running, now private to this computer. */
  reassignOrphans(): void {
    let moved = false
    for (const s of this.sessions) {
      if (!this.teams.has(s.teamId)) {
        s.teamId = this.teams.teamFor(s.repoKey)
        moved = true
      }
    }
    if (moved) this.changed()
  }

  async archive(id: string, deleteBranch: boolean): Promise<void> {
    const s = this.get(id)
    await this.stop(id)
    // Remove the link to the shared context first, so deleting the worktree can never reach into it.
    unlinkDir(join(s.worktree, '.agentdeck'))
    await g.removeWorktree(s.repo, s.worktree, s.branch, deleteBranch)
    this.sessions = this.sessions.filter((x) => x.id !== id)
    this.changed()
  }

  /** Ends a session's process and waits for it to exit (Windows keeps the folder locked until then). */
  private async stop(id: string): Promise<void> {
    const live = this.live.get(id)
    if (!live) return
    this.live.delete(id)
    const exited = new Promise<void>((resolve) => live.proc.onExit(() => resolve()))
    live.proc.kill()
    await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))])
  }

  /** Stops the agent; Resume starts it again where it left off. The worktree and branch stay. */
  async pause(id: string): Promise<void> {
    const s = this.get(id)
    await this.stop(id)
    s.status = 'exited'
    delete s.exitCode
    const note = '\r\n\x1b[2m[stopped · Resume to continue]\x1b[0m\r\n'
    this.notes.set(id, note)
    this.emit('data', id, note)
    this.changed()
  }

  isLive(id: string): boolean {
    return this.live.has(id)
  }

  worktreeOf(id: string): string {
    return this.get(id).worktree
  }

  dispose(): void {
    clearInterval(this.timer)
    clearInterval(this.teamTimer)
    clearTimeout(this.publishTimer)
    for (const l of this.live.values()) l.proc.kill()
  }
}
