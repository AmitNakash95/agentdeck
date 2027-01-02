import { userEnv } from './safe-path'
import { removeSessionFiles } from './session-files'
import type { ProfileHub, ProfileLaunch } from './profiles'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, delimiter, dirname, join } from 'node:path'
import { EventEmitter } from 'node:events'
import * as pty from 'node-pty'
import { AGENTS, MODEL_NAME, sharedTitle, usesClaude, type AgentId, type BranchState, type Insights, type Learning, type NewSessionInput, type ReviewItem, type ReviewView, type Session, LessonDetails } from '../shared/types'
import { approvedOnly, tally } from '../shared/review'
import { SESSION_FILE, findPr, nextStep, prNumber, sessionContext, upstreamOf } from './branch'
import * as g from './git'
import { tracksFile } from './git'
import { handoffPrompt, sessionRecap } from './metrics'
import { HANDOFF_PHASE, onlyDecoration, quietReason, stopAgent, type HandoffPhase } from './handoff'
import { readSubagents } from './subagents'
import { claudeFiles } from './tools/reader'
import { INSTALL_HINT, resolveAgent } from './agents'
import { lostSessions, noteSession, takeAway, type LostSession } from './recovery'
import { CONTEXT, HOME, WORKTREES, loadSessions, saveSessions } from './store'
import { LINK, TRACKED_CONTEXT, contextFolder, linkContext, tracksContext } from './contextlink'
import { Starts } from './starts'
import type { KnowledgeService } from './knowledge/service'
import type { LessonsService } from './team/lessons'
import { Team } from './team'
import { NewsTracker, newsNote } from './lessonnews'
import { writeOwnFile } from './safe-write'
import { REVIEW_FILE, cleanComments, reviewFile, reviewNote } from '../shared/review-comments'
import { shellArgs, unlinkDir, userShell, quoteArg, which } from './platform'
import { PERSONAL, type Teams } from './team/registry'
import { refusedForGood } from './team/backend'
import type { InitialContext } from './initialcontext'

const BACKLOG_LIMIT = 1_000_000 // characters of terminal output kept per session for replay
const ENDED_LIMIT = 200_000 // and of a process that ended, so finished tasks do not pile up
const QUIET_MS = 2_500 // no output for this long while alive => "waiting"

interface Live {
  proc: pty.IPty
  backlog: string
  lastOutput: number
  /** Recent output without decoration-only redraws: what a question is looked for in. */
  said: string
  /** All output so far that was not decoration, in characters: `said` and `backlog` stop growing at their limits. */
  total: number
  cols: number
  rows: number
}

function mtimeOf(f: string): number {
  try {
    return statSync(f).mtimeMs
  } catch {
    return 0
  }
}

export function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'session'
}

export { agentCommand, hasClaudeConversation } from './commands'
import { helpPrompt } from './team/help'
import { copyIncluded } from './worktree-files'
import { freeSlot, portEnv } from './ports'
import { CHECK_LOG, SUBTASKS_FILE, TEAMWORK_FILE, BOARD_FILE, type Host } from './orchestrator'
import { agentCommand, remoteName, ollamaEnv, ollamaModels, hasClaudeConversation } from './commands'
import { atomicDown } from './atomic'
import { availableModels, ensureModel, stopEngineSoon, type Endpoint } from './atomic-engine'
import { preparePi } from './pi'

export class SessionManager extends EventEmitter {
  private sessions: Session[] = loadSessions()
  private live = new Map<string, Live>()
  private readonly starts = new Starts()
  /** Sessions whose agent was given something to do since it started: only those are ever "done". */
  private readonly asked = new Set<string>()
  private disposed = false
  /** Worktrees being set up: not yet sessions, and not lost. */
  private creating = new Set<string>()
  private noted = new Map<string, string>()
  /** Messages for sessions that have no process (agent missing). */
  private notes = new Map<string, string>()
  private timer = setInterval(() => this.tick(), 1000)
  private news = new NewsTracker()
  private teamTimer = setInterval(() => void this.syncTeam(), 15_000)
  // Branches and pull requests change outside AgentDeck (CI, reviewers, merges): read them every two minutes.
  private branchTimer = setInterval(() => void this.refreshBranches(), 120_000)
  private branchFirst = setTimeout(() => void this.refreshBranches(), 5_000)
  // Spawned agents start and finish while the session works: read them often, cheaply (cached by file size).
  private subTimer = setInterval(() => this.refreshSubagents(), 3_000)
  private gh: Promise<string | null> | undefined

  /** Called when a repo's context folder is linked into a new worktree (to deliver its tools). */
  onContext?: (repoKey: string) => void
  /** The knowledge vault, when Settings has one: its notes server for agents, lessons as notes, digests. */
  knowledge?: KnowledgeService
  /** Every local session's own save_lesson / team_lessons, straight to its team's store. Always on; no setting gates it. */
  lessons?: LessonsService

  /** Puts the session's chosen agent in place and returns the sentence that tells its CLI to use it. */
  reviewHint?: (s: Session) => Promise<string>

  /** Initial context (preprompt and files) of teams and projects; delivered to every agent session when it starts. */
  initial?: InitialContext

  /** Setup commands of sessions not yet started; used once, never saved. */
  private setups = new Map<string, string>()

  /** Whether new Claude Code sessions start with Remote Control (the setting). */
  remoteDefault: () => boolean = () => false

  constructor(readonly teams: Teams) {
    super()
    // Sessions saved before repo keys existed get one now.
    for (const s of this.sessions) {
      delete s.news
      delete s.newsQueued
      delete s.remotePending
      delete s.check
      delete s.overlaps
    }
    for (const s of this.sessions) s.repoKey ??= `local/${basename(s.repo).toLowerCase()}`
    // Sessions from before multiple teams, or whose team was left, belong to the repo's team.
    for (const s of this.sessions) if (!teams.has(s.teamId)) s.teamId = teams.teamFor(s.repoKey, true)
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
   * The session's shared context folder: what its worktree sees as .agentdeck/. The link is checked and renewed on the
   * way; a branch may have put something else at that name, so AgentDeck writes to the folder itself, never through it.
   */
  contextFor(s: Session): string {
    const dir = contextFolder(CONTEXT, this.teams.get(s.teamId).id, s.repoKey)
    this.linked(s, dir)
    return dir
  }

  private readonly unlinked = new Set<string>()
  private linked(s: Session, dir: string): void {
    if (linkContext(s.worktree, dir, CONTEXT)) return void this.unlinked.delete(s.id)
    if (this.unlinked.has(s.id) || !existsSync(s.worktree)) return
    this.unlinked.add(s.id)
    this.say(s.id, `This branch has its own ${LINK}, so AgentDeck’s lessons and tools are not linked into this session.`)
  }

  /** A line of AgentDeck's own in the session's terminal. */
  private say(id: string, text: string): void {
    const note = `\x1b[33m${text}\x1b[0m\r\n`
    const live = this.live.get(id)
    if (live) live.backlog += note
    else this.notes.set(id, (this.notes.get(id) ?? '') + note)
    this.emit('data', id, note)
  }

  /**
   * Rewrites .agentdeck/LEARNINGS.md from a team's learnings for a repo, in the context folder that every session of
   * that team and repo links. Returns the file.
   * again: rewrite it once more if a server that was not waited for answers after all.
   */
  async refreshLearnings(teamId: string, repoKey: string, again = true): Promise<string> {
    const later = again ? () => void this.refreshLearnings(teamId, repoKey, false).catch(() => '') : undefined
    const learnings = await this.teams.get(teamId).learnings(repoKey, later)
    const text = Team.render(repoKey, learnings)
    const dir = contextFolder(CONTEXT, teamId, repoKey)
    const file = join(dir, 'LEARNINGS.md')
    for (const s of this.sessions) if (s.repoKey === repoKey && this.teams.get(s.teamId).id === teamId) this.linked(s, dir)
    // Keep notes written by hand before learnings were managed here.
    let current: string | null = null
    try {
      current = readFileSync(file, 'utf8')
    } catch {
      /* none yet */
    }
    if (current !== null && !current.includes(Team.MARKER)) writeOwnFile(join(dir, 'LEARNINGS.old.md'), current)
    writeOwnFile(file, text)
    await this.refreshKnowledge(repoKey, [dirname(file)], this.teams.get(teamId).name, learnings)
    return file
  }

  /** Lessons into the vault as notes (once each), then the project's KNOWLEDGE.md. A broken vault never breaks lessons. */
  private async refreshKnowledge(repoKey: string, dirs: string[], team: string, learnings: Learning[]): Promise<void> {
    if (!this.knowledge?.enabled) return
    try {
      await this.knowledge.importLessons(team, approvedOnly(learnings))
      this.knowledge.writeDigest(repoKey, dirs)
    } catch {
      /* the vault is unreachable: the next refresh tries again */
    }
  }

  /**
   * Housekeeping for the vault, every two minutes: files what agents left in inbox folders, sends notes marked
   * `share: team` to their team, and rewrites every project's KNOWLEDGE.md (agents may have saved notes since).
   */
  async refreshDigests(): Promise<void> {
    if (!this.knowledge?.enabled) return
    const dirs = new Map<string, Set<string>>()
    for (const s of this.sessions) {
      if (existsSync(s.worktree)) dirs.set(s.repoKey, (dirs.get(s.repoKey) ?? new Set()).add(this.contextFor(s)))
    }
    for (const [repo, set] of dirs) {
      try {
        await this.knowledge.inbox(repo, [...set])
        this.knowledge.writeDigest(repo, [...set])
      } catch {
        /* see above */
      }
    }
    await this.shareKnowledge().catch(() => undefined)
    await this.recordDecisionNotes().catch(() => undefined)
  }

  /**
   * Project decisions written as `type: decision` notes go into the project's decision history (once each), with who wrote
   * them: an agent (its name and session) or a person. The note itself stays where it is.
   */
  private async recordDecisionNotes(): Promise<void> {
    const k = this.knowledge
    if (!k) return
    for (const n of k.pendingDecisions()) {
      const mine = this.sessions.filter((x) => x.repoKey === n.project)
      // A note names its team; one that no open session belongs to waits, rather than going to another team.
      const s = n.team ? mine.find((x) => [this.teams.get(x.teamId).id, this.teams.get(x.teamId).name].includes(n.team!)) : mine[0]
      if (!s) continue
      const team = this.teams.get(s.teamId)
      await team.refreshRules()
      if (team.lockReason(s.repoKey, s.repo)) continue
      const decision = {
        id: crypto.randomUUID(),
        repo: s.repoKey,
        kind: 'decision' as const,
        subject: n.id,
        text: `${n.title}\n${n.body}`.slice(0, 4000),
        actor: n.author || team.config.user,
        by: n.agent ? ('agent' as const) : ('person' as const),
        ...(n.agent ? { agent: n.agent } : {}),
        at: new Date().toISOString()
      }
      try {
        await team.record(decision)
        k.markAudited(n.id)
      } catch {
        /* this one again next time; the others still go */
      }
    }
  }

  /**
   * The vault is an extra copy of lessons, never the only one. Notes you marked `share: team` and lessons agents wrote
   * straight into the vault go to the project's team (or the local Personal store), once each, if that team accepts the
   * repository. Notes you wrote by hand stay in the vault unless you mark them.
   */
  private async shareKnowledge(): Promise<void> {
    const k = this.knowledge
    if (!k) return
    const explicit = k.pendingShares()
    const ids = new Set(explicit.map((n) => n.id))
    const agent = k.pendingLessons().filter((n) => !ids.has(n.id))
    for (const n of [...explicit, ...agent]) {
      const mine = this.sessions.filter((x) => x.repoKey === n.project)
      // A note names its team; one that no open session belongs to waits, rather than going to another team.
      const s = n.team ? mine.find((x) => [this.teams.get(x.teamId).id, this.teams.get(x.teamId).name].includes(n.team!)) : mine[0]
      if (!s) continue
      const team = this.teams.get(s.teamId)
      // Marking a note `share: team` means "a team"; agent lessons also belong in the Personal store.
      if (team.id === PERSONAL && !agent.includes(n)) continue
      await team.refreshRules()
      if (team.lockReason(s.repoKey, s.repo)) continue
      const text = `${n.title}\n${n.body}`.slice(0, 4000)
      const input = { repo: s.repoKey, text, session: 'Knowledge vault', agent: Object.hasOwn(AGENTS, n.agent) ? (n.agent as AgentId) : 'shell' }
      try {
        if (agent.includes(n)) {
          // An agent wrote it: it waits in Review as a suggestion, and no session reads it until a person approves it.
          const r = await team.suggestLesson(input)
          k.markShared(n.id, 'learning' in r ? r.learning.id : undefined)
          continue
        }
        const learning = await team.addLearning(input)
        k.markShared(n.id, learning.id)
        await this.refreshLearnings(team.id, s.repoKey).catch(() => '')
      } catch (e) {
        // Refused for now (a sign-in that only reads, a repository just closed): the note waits, the others still go.
        if (!refusedForGood(e)) continue
        // The note stays in the vault; the other notes still go.
        team.onRefused?.('lesson', text, (e as Error).message)
        k.markShared(n.id)
      }
    }
  }

  /** Learnings for every team and repo that has a session, e.g. after joining a team. */
  async refreshAllLearnings(): Promise<void> {
    const pairs = new Set(this.sessions.map((s) => `${this.teams.get(s.teamId).id}\n${s.repoKey}`))
    await Promise.all([...pairs].map((p) => this.refreshLearnings(...(p.split('\n') as [string, string])).catch(() => '')))
  }

  /**
   * Everything each team already knows into the vault: every approved lesson and written decision, of every
   * repository, whether or not a session is open on it. Once each, so running it again adds only what is new.
   */
  async backfillVault(): Promise<void> {
    const k = this.knowledge
    if (!k?.enabled) return
    for (const team of this.teams.all()) {
      try {
        await k.importLessons(team.name, approvedOnly(await team.learnings('all')))
        await k.importDecisions(team.name, await team.decisions('all'))
      } catch {
        /* this team again at the next sync */
      }
    }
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
    // Kept beside each worktree, so a lost session list can be rebuilt as it was.
    for (const s of this.sessions) {
      const note = JSON.stringify([s.title, s.teamId, s.hidden, s.privateTitle, s.model, s.baseBranch, s.help])
      if (this.noted.get(s.id) === note) continue
      noteSession(s)
      this.noted.set(s.id, note)
    }
    for (const s of this.sessions) {
      if (this.lastStatus.get(s.id) !== s.status) {
        // Add the stretch that just ended to its state's total.
        const was = this.lastStatus.get(s.id)
        if (was && s.statusSince) {
          const t = (s.timing ??= { working: 0, waiting: 0, waits: 0 })
          const spent = Math.max(0, Date.now() - s.statusSince)
          if (was === 'running') t.working += spent
          // Ready is not waiting for you: nothing was asked of it yet.
          if (was === 'waiting' && !s.idle) t.waiting += spent
        }
        if (was && s.status === 'waiting' && !s.idle) (s.timing ??= { working: 0, waiting: 0, waits: 0 }).waits++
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
  /** Writes the MCP config a helping session needs (index.ts has the team). */
  helpMcpFile?: (session: Session) => Promise<string | null>

  /** Your profiles, and how one of your agents is put into a session (set by the app). */
  profiles?: {
    hub: ProfileHub
    addAgent: (s: Session, agentId: string) => Promise<string>
  }

  async create(input: NewSessionInput, from?: { prompt: string; ticket?: NonNullable<Session['ticket']>; moreTickets?: Session['moreTickets']; help?: Session['help'] }): Promise<Session> {
    const repo = await g.repoRoot(input.repo)
    const profile = input.profile && usesClaude(input.agent) ? this.profiles?.hub.find(input.profile) : undefined
    if (input.profile && usesClaude(input.agent) && !profile) throw new Error('That profile no longer exists.')
    let model = input.model?.trim() || profile?.model || ''
    if (model && !MODEL_NAME.test(model)) throw new Error(`"${model}" is not a model name.`)
    if (input.agent === 'ollama' && !model) {
      // A local model is required: take the newest one Ollama has.
      model = (await ollamaModels())[0] ?? ''
      if (!model) throw new Error('Ollama has no models, or is not running. Start it and pull one, e.g. `ollama pull qwen3-coder`.')
    }
    if (input.agent === 'atomic' && !model) {
      model = (await availableModels())[0] ?? ''
      if (!model) throw new Error(atomicDown())
    }
    let baseBranch = input.baseBranch || (await g.currentBranch(repo))
    g.checkBase(baseBranch)
    // A detached HEAD: compare against the commit itself, as "HEAD" would mean the session's own branch.
    if (baseBranch === 'HEAD') baseBranch = (await g.git(repo, ['rev-parse', 'HEAD'])).trim()
    // The team, checked before anything is created: a repository its team does not accept (the admin's list, or the
    // repository's .agentdeck.json) is refused when you chose that team, and stays Personal when it was only the default.
    const key = await g.repoKey(repo)
    const chosen = this.teams.has(input.teamId) ? input.teamId! : null
    let teamId = chosen ?? this.teams.teamFor(key)
    const team = this.teams.get(teamId)
    await team.refreshRules(10_000)
    const locked = team.lockReason(key, repo)
    if (locked && chosen) throw new Error(`Not shared with ${team.name}: ${locked}. Choose Personal or another team.`)
    if (locked) teamId = PERSONAL
    const id = randomBytes(4).toString('hex')
    let title = input.title.trim().slice(0, 120)
    let branch: string
    let base = baseBranch
    let existing = false
    if (input.from?.trim()) {
      // An existing branch or pull request: work on it as it is, and push to it.
      const target = await this.resolveFrom(repo, input.from.trim(), baseBranch)
      branch = target.branch
      base = target.base
      title ||= target.title
      existing = true
    }
    // A private title is the task's prompt: the branch is pushed and published, so it is not built from it.
    const name = `${input.privateTitle ? 'task' : slug(title || (existing ? branch! : '')) || 'session'}-${id}`
    branch ??= `agent/${name}`
    const worktree = join(WORKTREES, slug(basename(repo)), name)
    this.creating.add(worktree)
    let made = !existing
    try {
      if (existing) made = await g.addExistingWorktree(repo, worktree, branch)
      else await g.addWorktree(repo, worktree, branch, baseBranch)
      if (await tracksContext(worktree, 'HEAD')) throw new Error(TRACKED_CONTEXT)
      await this.prepare(repo, worktree, key, teamId, !from?.help)
      // The team's newest initial context, if its server can be reached (else the last copy is used). One that has just
      // left a request unanswered is not waited for: the last copy now, the new one from the next start.
      const context = this.initial?.sync(team, 30_000).catch(() => undefined)
      if (!team.backend.silent) await context
    } catch (e) {
      // Half a session helps nobody: nothing was worked on in it yet. A branch that was there before stays.
      this.creating.delete(worktree)
      unlinkDir(join(worktree, LINK))
      if (existsSync(worktree)) await g.removeWorktree(repo, worktree, branch, made).catch((err) => console.error('undoing', worktree, err))
      throw e
    }

    const session: Session = {
      id,
      // No task given: name it for the agent; rename it any time.
      title: title || `${AGENTS[input.agent].label} session`,
      ...(existing && { borrowed: true }),
      ...(input.privateTitle && { privateTitle: true }),
      // Personal is shared with nobody, so there is nothing to hide there.
      ...(input.hidden && teamId !== PERSONAL && { hidden: true }),
      agent: input.agent,
      repo,
      branch,
      baseBranch: base,
      repoKey: key,
      teamId,
      worktree,
      createdAt: Date.now(),
      status: 'running',
      ...(model && { model }),
      ...(input.agent === 'claude' && (input.remoteControl ?? this.remoteDefault()) && { remoteControl: true }),
      ...(from?.ticket && { ticket: from.ticket }),
      ...(from?.help && { help: from.help }),
      ...(from?.moreTickets && { moreTickets: from.moreTickets }),
      ...((input.reviewAgent || profile?.reviewer) && input.agent !== 'shell' && { reviewAgent: { id: input.reviewAgent || profile!.reviewer } }),
      ...(profile && { profile: { id: profile.id, name: profile.title } }),
      ...(profile?.check && { profileCheck: profile.check }),
      slot: freeSlot(this.sessions)
    }
    if (from) this.firstPrompt.set(id, from.prompt)
    const setup = (profile?.setup || input.setup)?.replace(/[\r\n]+/g, ' ').trim()
    if (setup) this.setups.set(id, setup)
    this.sessions.unshift(session)
    this.creating.delete(worktree)
    this.changed()
    await this.begin(session, async (current) => {
      await this.refreshBranch(id).catch(() => undefined)
      await this.spawn(session, false, current)
    })
    return session
  }

  /** What a new worktree gets before its agent starts: AgentDeck's files kept out of git, your ignored files, the shared context. */
  private async prepare(repo: string, worktree: string, key: string, teamId: string, assign: boolean): Promise<void> {
    await g.excludeInRepo(repo, `/${SESSION_FILE}`)
    await g.excludeInRepo(repo, `/${CHECK_LOG}`)
    await g.excludeInRepo(repo, `/${SUBTASKS_FILE}`)
    await g.excludeInRepo(repo, `/${TEAMWORK_FILE}`)
    await g.excludeInRepo(repo, `/${BOARD_FILE}`)
    await g.excludeInRepo(repo, `/${REVIEW_FILE}`)
    // Only a new worktree: one that already exists keeps its own files.
    await copyIncluded(repo, worktree).catch((e) => console.error('.worktreeinclude:', e))

    // Link the shared context folder into the worktree and keep it out of git.
    // Helping once does not change which team your own sessions on this repository go to.
    if (assign) this.teams.assign(key, teamId)
    await g.excludeInRepo(repo, LINK)
    linkContext(worktree, contextFolder(CONTEXT, teamId, key), CONTEXT)
    this.onContext?.(key)
    await this.refreshLearnings(teamId, key)
  }

  /** One start per session at a time; `current()` is false once it was stopped, archived, or the app is quitting. */
  private begin(s: Session, start: (current: () => boolean) => Promise<void>): Promise<void> {
    if (this.archiving.has(s.id)) return Promise.reject(new Error('This session is being archived.'))
    return this.starts.run(s.id, (current) => start(() => current() && !this.disposed && this.sessions.includes(s)))
  }

  /**
   * Writes the team's and project's initial context into the session's .agentdeck folder, as it is now (a restart
   * picks up changes). Returns whether the session has any. Never blocks a start: a failure is logged.
   */
  private deliverInitial(s: Session): boolean {
    if (!this.initial || s.agent === 'shell') return false
    try {
      const team = this.teams.get(s.teamId)
      return this.initial.deliver(team.id, team.name, s.repoKey, this.contextFor(s))
    } catch (e) {
      console.error('Initial context:', (e as Error).message)
      return false
    }
  }

  /** The branch and base for an existing branch name or pull request (#12 or its URL). */
  private async resolveFrom(repo: string, ref: string, fallbackBase: string): Promise<{ branch: string; base: string; title: string }> {
    const n = prNumber(ref)
    if (n !== null) {
      const gh = await this.ghPath()
      if (!gh) throw new Error('Install the GitHub CLI (gh) and sign in (gh auth login) to start from a pull request.')
      const pr = await findPr(repo, gh, n)
      if (!pr) throw new Error(`No pull request #${n} in this repository.`)
      if (pr.state === 'merged' || pr.state === 'closed') throw new Error(`#${n} is ${pr.state}. Start from ${pr.base} instead.`)
      return { branch: pr.head, base: await g.baseRef(repo, pr.base), title: pr.title }
    }
    const branch = ref.replace(/^origin\//, '').replace(/^refs\/heads\//, '')
    if (!g.BRANCH_NAME.test(branch)) throw new Error(`"${ref}" is not a branch name or pull request.`)
    return { branch, base: fallbackBase, title: '' }
  }

  private ghPath(): Promise<string | null> {
    this.gh ??= which('gh').catch(() => null)
    return this.gh
  }

  /**
   * Reads the session's upstream and pull request, keeps them on the session, follows the pull request's base, and
   * tells the agent in .agentdeck-session.md. Emits 'branch' with the old and new state for notifications.
   */
  async refreshBranch(id: string): Promise<BranchState> {
    const s = this.get(id)
    if (!existsSync(s.worktree)) return s.branchState ?? { upstream: null, pr: null, next: null, checkedAt: Date.now() }
    const upstream = await upstreamOf(s.worktree)
    const gh = await this.ghPath()
    let pr = s.branchState?.pr ?? null
    let note: string | undefined
    if (!gh) note = 'Install the GitHub CLI (gh) and sign in to see this branch’s pull request.'
    else if (upstream || pr || s.pr) {
      // Never pushed and no PR known: there is nothing on GitHub to ask about.
      try {
        const found = await findPr(s.worktree, gh, s.branch)
        pr = found && found.head === s.branch ? found : null
      } catch (e) {
        note = `Could not read the pull request: ${(e as Error).message}`
      }
    }
    if (pr && (pr.state === 'open' || pr.state === 'draft') && pr.base !== s.baseBranch.replace(/^origin\//, '')) {
      // The pull request decides what the branch merges into (diffs, handoffs and the agent follow it).
      s.baseBranch = await g.baseRef(s.repo, pr.base)
    }
    const ahead = Number((await g.git(s.worktree, ['rev-list', '--count', `${s.baseBranch}..HEAD`]).catch(() => '0')).trim()) || 0
    const prev = s.branchState
    const state: BranchState = { upstream, pr, next: null, checkedAt: Date.now(), ...(note ? { note } : {}) }
    state.next = nextStep(s, state, ahead)
    s.branchState = state
    if (pr) s.pr = pr.url
    // Merged: the work is in. Resolved, once (reopening it is yours).
    if (pr?.state === 'merged' && prev?.pr?.state !== 'merged') s.resolved = true
    const file = join(s.worktree, SESSION_FILE)
    const text = sessionContext(s, state)
    let current = ''
    try {
      current = readFileSync(file, 'utf8')
    } catch {
      /* not written yet */
    }
    if (current !== text) writeOwnFile(file, text)
    const same = (a?: BranchState) => JSON.stringify({ ...a, checkedAt: 0 }) === JSON.stringify({ ...state, checkedAt: 0 })
    if (!same(prev)) {
      this.emit('branch', s, prev, state)
      this.changed()
    }
    return state
  }

  /** The agents each live Claude Code session spawned, from its latest transcript. */
  refreshSubagents(): void {
    let changed = false
    for (const s of this.sessions) {
      if (!usesClaude(s.agent) || !this.live.has(s.id)) continue
      const latest = claudeFiles(s.worktree)
        .map((f) => ({ f, at: mtimeOf(f) }))
        .sort((a, b) => b.at - a.at)[0]?.f
      const all = latest ? readSubagents(latest) : []
      const next = all.length ? { running: all.filter((a) => a.state === 'running').length, total: all.length, recent: all.slice(-8) } : undefined
      if (JSON.stringify(next) !== JSON.stringify(s.subagents)) {
        if (next) s.subagents = next
        else delete s.subagents
        changed = true
      }
    }
    if (changed) this.changed()
  }

  async refreshBranches(): Promise<void> {
    for (const s of [...this.sessions]) await this.refreshBranch(s.id).catch(() => undefined)
  }

  /**
   * Gives the agent a task (fix the checks, resolve conflicts, answer a review): typed into its prompt. A stopped
   * agent is resumed first, and the task is typed once it is ready.
   */
  async ask(id: string, prompt: string): Promise<void> {
    const s = this.get(id)
    if (s.agent === 'shell') throw new Error('This is a shell session; there is no agent to ask.')
    if (!this.live.has(id)) {
      await this.restart(id)
      const until = Date.now() + 30_000
      while (s.status !== 'waiting' && this.live.has(id) && Date.now() < until) await new Promise((r) => setTimeout(r, 300))
    }
    if (!this.live.has(id)) throw new Error('The agent did not start.')
    this.write(id, prompt)
    await new Promise((r) => setTimeout(r, 250))
    this.write(id, '\r')
  }

  /** Why a message cannot be typed into the session's agent right now, or null. */
  blocked(id: string): string | null {
    const s = this.get(id)
    if (s.agent === 'shell') return 'This is a shell session; there is no agent to ask.'
    if (this.live.has(id) && s.status === 'waiting' && s.attention && s.attention !== 'done') return 'The agent is waiting for your answer. Answer it first, then try again.'
    if (this.live.has(id) && this.news.hasDraft(id)) return 'There is unsent text in the terminal. Send or clear it first, then try again.'
    return null
  }

  /** Pushes the session's branch to origin (sets the upstream the first time). */
  async push(id: string): Promise<void> {
    const s = this.get(id)
    await g.git(s.worktree, ['push', '-u', 'origin', `HEAD:refs/heads/${s.branch}`])
    await this.refreshBranch(id)
  }

  /**
   * What the session's profile adds to its launch, written afresh; undefined without one. null when it could not be
   * set up: the agent is then not started, since it would run without the profile's rules.
   */
  private async applyProfile(s: Session): Promise<ProfileLaunch | undefined | null> {
    if (!s.profile || !this.profiles || !usesClaude(s.agent)) return undefined
    delete s.profile.problem
    const problems: string[] = []
    const say = (text: string) => {
      // Kept on the session: the agent's screen soon covers the terminal line.
      problems.push(text)
      s.profile = { ...s.profile!, problem: problems.join(' ') }
      const note = `\x1b[33m${text}\x1b[0m\r\n`
      this.notes.set(s.id, (this.notes.get(s.id) ?? '') + note)
      this.emit('data', s.id, note)
    }
    const p = this.profiles.hub.find(s.profile.id)
    if (!p) {
      delete s.profileCheck
      say(`The profile "${s.profile.name}" was deleted: this session runs without it.`)
      return undefined
    }
    s.profile = { id: p.id, name: p.title }
    if (p.check) s.profileCheck = p.check
    else delete s.profileCheck
    const agents: string[] = []
    for (const id of p.agents) {
      try {
        agents.push(await this.profiles.addAgent(s, id))
      } catch (e) {
        say(`An agent of the profile was not added: ${(e as Error).message}`)
      }
    }
    try {
      return this.profiles.hub.launch(s.id, p, agents.length ? [`The user's agents for this work, call them as subagents when they fit: ${agents.join(', ')}.`] : [])
    } catch (e) {
      say(`The profile "${p.title}" could not be set up, so the agent was not started: ${(e as Error).message}`)
      s.status = 'exited'
      s.exitCode = 1
      this.changed()
      return null
    }
  }

  private async spawn(session: Session, resume: boolean, current: () => boolean): Promise<void> {
    // Full terminal reset, so a restart does not draw over the previous run's screen.
    this.emit('data', session.id, '\x1bc')
    const bin = await resolveAgent(session.agent)
    if (!current()) return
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
    const launch = await this.applyProfile(session)
    if (launch === null || !current()) return
    // A new agent process reads the current lessons: news counts from here.
    this.news.start(session.id)
    delete session.news
    delete session.newsQueued
    // The new process takes the switch as it is now.
    delete session.remotePending
    // Forgotten only once the agent is started with it.
    let prompt = this.firstPrompt.get(session.id)
    // A helping session that never got as far as a conversation is told its task again.
    if (session.help && !prompt && !(session.ran && hasClaudeConversation(session.worktree))) (prompt = helpPrompt(session.help.request)), (resume = false)
    const team = session.agent === 'shell' ? undefined : this.teams.get(session.teamId)
    const extras =
      session.agent === 'shell'
        ? undefined
        : await this.knowledge
            ?.extras({ sessionId: session.id, title: session.title, agent: session.agent, repoKey: session.repoKey, worktree: session.worktree, author: this.nameIn(this.teamOf(session)), team: team!.name })
            .catch(() => null)
    if (session.agent === 'gemini' && (await tracksFile(session.worktree, '.gemini/settings.json')))
      this.say(session.id, 'This repository keeps .gemini/settings.json in git, so AgentDeck’s lesson tools are not added to it. Gemini still reads the lessons file.')
    // Sequential, not Promise.all: a Gemini session has both touching the same .gemini/settings.json, and they must not race each other's read-modify-write.
    const lessonExtras =
      session.agent === 'shell'
        ? undefined
        : await this.lessons
            ?.extras({ sessionId: session.id, agent: session.agent, repoKey: session.repoKey, worktree: session.worktree, teamDir: team!.dir, teamId: team!.id, team: team! })
            .catch(() => null)
    let review = ''
    if (session.reviewAgent && this.reviewHint) {
      try {
        review = await this.reviewHint(session)
      } catch (e) {
        const note = `\x1b[33mYour agent was not set up: ${(e as Error).message}\x1b[0m\r\n`
        this.emit('data', session.id, note)
      }
    }
    // Codex and Gemini take no system prompt: a new conversation is told in its first message.
    if (review && !usesClaude(session.agent) && !(resume && session.ran)) prompt = prompt ? `${prompt}\n\n${review}` : `${review} Wait for my task.`
    // Helping a teammate: the team server's tools, and the agent asks before it acts, so you can watch and stop it.
    let helping = ''
    if (session.help) {
      const file = await this.helpMcpFile?.(session).catch((e: Error) => {
        this.emit('data', session.id, `\x1b[33mThe team server's tools are missing: ${e.message}\x1b[0m\r\n`)
        return null
      })
      helping = `${file ? `--mcp-config ${quoteArg(file)} ` : ''}--permission-mode default`
    }
    const merged = { flags: [launch?.flags, extras?.flags, lessonExtras?.flags, helping].filter(Boolean).join(' '), hint: [extras?.hint, lessonExtras?.hint, usesClaude(session.agent) ? review : ''].filter(Boolean).join(' ') }
    if (!current()) return
    const initial = this.deliverInitial(session)
    const context = this.contextFor(session)
    const cmd =
      session.agent === 'shell' ? undefined : agentCommand(session.agent, bin, resume && !!session.ran, session.worktree, prompt, session.model, merged, initial, session.remoteControl ? session.title : undefined)
    session.slot ??= freeSlot(this.sessions)
    const setup = this.setups.get(session.id)
    let local: Record<string, string> = session.agent === 'ollama' ? ollamaEnv() : {}
    if (session.agent === 'atomic') {
      let server: Endpoint
      try {
        server = await ensureModel(session.model ?? '', (note) => this.emit('data', session.id, `\x1b[2m${note}\x1b[0m\r\n`))
      } catch (e) {
        if (!current()) return
        const note = `\x1b[33m${(e as Error).message}\x1b[0m\r\nThen press Resume.\r\n`
        this.notes.set(session.id, (this.notes.get(session.id) ?? '') + note)
        this.emit('data', session.id, note)
        session.status = 'exited'
        session.exitCode = 1
        this.changed()
        return
      }
      if (!current()) return this.releaseEngine()
      local = { PI_CODING_AGENT_DIR: preparePi(session.worktree, session.model ?? '', server, { ...extras?.mcp, ...lessonExtras?.mcp }), PI_OFFLINE: '1' }
    }
    // A login shell gives the agent the same PATH the user has in their terminal.
    const options = {
      name: 'xterm-256color',
      cwd: session.worktree,
      cols: 120,
      rows: 32,
      env: {
        ...userEnv(),
        TERM: 'xterm-256color',
        ...portEnv(session),
        COLORTERM: 'truecolor',
        ...launch?.env,
        ...local,
        ...lessonExtras?.env,
        AGENTDECK_SESSION: session.id,
        // The folder itself, not the link in the worktree: a branch can replace that, and what is in it runs as you.
        AGENTDECK_CONTEXT: context,
        // The project's accepted tools (see .agentdeck/TOOLS.md).
        PATH: [join(context, 'bin'), ...(launch?.bin ? [launch.bin] : []), process.env.PATH ?? ''].join(delimiter)
      } as Record<string, string>
    }
    let proc: pty.IPty
    try {
      proc = pty.spawn(userShell(), shellArgs(setup ? withSetup(setup, cmd) : cmd), options)
    } catch (e) {
      this.say(session.id, `The terminal could not be opened: ${(e as Error).message}. Press Resume to try again.`)
      session.status = 'exited'
      session.exitCode = 1
      this.changed()
      return
    }
    session.ran = true
    this.setups.delete(session.id)
    this.firstPrompt.delete(session.id)
    // A new conversation without a task waits for one: it is ready, not done.
    if (prompt || (resume && cmd)) this.asked.add(session.id)
    else this.asked.delete(session.id)
    const live: Live = { proc, backlog: session.profile?.problem ? `\x1b[33m${session.profile.problem}\x1b[0m\r\n` : '', said: '', total: 0, lastOutput: Date.now(), cols: 120, rows: 32 }
    this.live.set(session.id, live)
    session.status = 'running'
    delete session.idle
    delete session.exitCode

    proc.onData((data) => {
      // Once it is being stopped, what it still prints would land in the screen of the one that follows.
      if (this.live.get(session.id)?.proc !== proc) return
      live.backlog = (live.backlog + data).slice(-BACKLOG_LIMIT)
      this.emit('data', session.id, data)
      if ((usesClaude(session.agent) || session.agent === 'atomic') && onlyDecoration(data)) return
      live.said = (live.said + data).slice(-20_000)
      live.total += data.length
      live.lastOutput = Date.now()
      if (session.status !== 'running') {
        session.status = 'running'
        this.changed()
      }
    })
    proc.onExit(({ exitCode }) => {
      if (this.live.get(session.id)?.proc !== proc) return
      this.live.delete(session.id)
      session.status = 'exited'
      if (session.agent === 'atomic') this.releaseEngine()
      // Quitting ended it: that is neither done nor an error.
      if (this.disposed) return this.changed()
      session.exitCode = exitCode
      const note = `\r\n\x1b[2m[process exited with code ${exitCode}]\x1b[0m\r\n`
      // Kept for a terminal that is opened only now.
      this.notes.set(session.id, (live.backlog + note).slice(-ENDED_LIMIT))
      this.emit('data', session.id, note)
      // Ending for a handoff is not news.
      if (!session.handoff) this.emit('attention', session, 'exited')
      this.changed()
    })
  }

  private tick(): void {
    const now = Date.now()
    for (const s of this.sessions) {
      const live = this.live.get(s.id)
      if (live && s.status === 'running' && now - live.lastOutput > QUIET_MS) {
        s.status = 'waiting'
        s.attention = quietReason(live.said, s.agent === 'shell' ? undefined : (sessionRecap(s)?.lastReport ?? undefined))
        if (s.agent === 'shell' || !this.asked.has(s.id)) s.idle = true
        else delete s.idle
        // Nothing was asked of it, so nothing is done: only a question is worth telling you about.
        if (!s.idle || s.attention === 'input') this.emit('attention', s, 'waiting')
        this.changed()
      }
      if (s.remotePending && this.canTell(s)) void this.applyRemote(s).catch((e) => console.error('Remote Control:', e))
      else if (s.newsQueued && this.canTell(s)) void this.tellNews(s)
      else if (s.reviewQueued && this.canTell(s)) void this.tellReview(s)
    }
  }

  write(id: string, data: string): void {
    const s = this.sessions.find((x) => x.id === id)
    // Enter on a question of a new agent (trust this folder? log in?) is an answer, not yet a task.
    if (/\r/.test(data) && !(s?.status === 'waiting' && s.attention === 'input')) this.asked.add(id)
    try {
      this.live.get(id)?.proc.write(data)
    } catch {
      /* the process just exited: node-pty throws a native error that would otherwise take the whole app down */
    }
  }

  /** What you type: sending the agent something (Enter) reopens a resolved session. */
  input(id: string, data: string): void {
    const s = this.sessions.find((x) => x.id === id)
    this.news.typed(id, data)
    if (s?.resolved && /\r/.test(data)) {
      delete s.resolved
      this.changed()
    }
    this.write(id, data)
  }

  /** Marks a session resolved (or open again). */
  resolve(id: string, resolved: boolean): void {
    const s = this.get(id)
    if (resolved) s.resolved = true
    else delete s.resolved
    this.changed()
  }

  resize(id: string, cols: number, rows: number): void {
    const live = this.live.get(id)
    if (!live || cols < 2 || rows < 2 || (live.cols === cols && live.rows === rows)) return
    live.cols = cols
    live.rows = rows
    try {
      live.proc.resize(cols, rows)
    } catch {
      /* exited a moment ago */
    }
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
    // A name you typed yourself is meant to be seen.
    delete s.privateTitle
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

  async handoff(id: string, force = false): Promise<void> {
    const s = this.get(id)
    if (s.agent === 'shell') throw new Error('A shell has no conversation to hand off')
    await this.starts.settled(id)
    if (this.archiving.has(id)) throw new Error('This session is being archived.')
    if (s.handoff) throw new Error('A handoff is already under way.')
    const note = (text: string) => {
      const line = `\r\n\x1b[2m[handoff · ${text}]\x1b[0m\r\n`
      const live = this.live.get(id)
      if (live) live.backlog += line
      this.emit('data', id, line)
    }
    const setPhase = (p: HandoffPhase | undefined) => {
      if (p) {
        s.handoff = p
        note(HANDOFF_PHASE[p])
      } else delete s.handoff
      this.changed()
    }
    this.stopped.delete(id)
    try {
      // The old conversation ends before the new one starts: never two agents in one worktree.
      const how = await stopAgent(
        s.agent,
        {
          status: () => s.status,
          live: () => this.live.has(id),
          screen: () => this.live.get(id)?.backlog.slice(-20_000) ?? '',
          output: () => this.live.get(id)?.total ?? 0,
          write: (d) => this.write(id, d),
          kill: () => this.stop(id)
        },
        { force, onPhase: setPhase }
      )
      // Stopped by you meanwhile: that is what you wanted last.
      if (this.stopped.has(id)) return
      if (how === 'killed' && !force) note('it did not exit in time, so it was stopped')
      setPhase('starting')
      await this.begin(s, (current) => this.startFresh(s, current))
    } finally {
      setPhase(undefined)
    }
  }

  /** Sessions stopped by you since their handoff began. */
  private readonly stopped = new Set<string>()

  /** A new conversation in the same worktree, briefed on the work so far. */
  private async startFresh(s: Session, current: () => boolean): Promise<void> {
    const id = s.id
    const files = await g
      .git(s.worktree, ['diff', '--name-only', `${s.baseBranch}...HEAD`])
      .then((o) => o.split('\n').filter(Boolean))
      .catch(() => [] as string[])
    const status = await g.git(s.worktree, g.STATUS).catch(() => '')
    for (const l of status.split('\n').filter(Boolean)) {
      const f = l.slice(3).replace(/^.* -> /, '')
      if (!files.includes(f) && !f.startsWith('.agentdeck')) files.push(f)
    }
    const commits = Number((await g.git(s.worktree, ['rev-list', '--count', `${s.baseBranch}..HEAD`]).catch(() => '0')).trim()) || 0
    const prompt = handoffPrompt(s, sessionRecap(s), { commits, files, uncommitted: status.trim().length > 0 })
    if (!current()) return
    await this.stop(id)
    this.notes.delete(id)
    this.firstPrompt.set(id, s.help ? `${helpPrompt(s.help.request)}\n\n${prompt}` : prompt)
    s.handoffs = (s.handoffs ?? 0) + 1
    // A new conversation: not --continue / resume.
    await this.spawn(s, false, current)
    this.changed()
  }

  /** Starts the agent (again). A second click joins the start under way: never two agents in one worktree. */
  async restart(id: string): Promise<void> {
    const s = this.get(id)
    if (s.handoff && !this.starts.has(id)) throw new Error('A handoff is under way: it starts the agent when it is done.')
    await this.begin(s, async (current) => {
      // The old process is gone before the new one starts.
      await this.stop(id)
      if (!current()) return
      this.notes.delete(id)
      await this.spawn(s, true, current)
    })
    this.changed()
  }

  diff(id: string) {
    const s = this.get(id)
    return g.diffSinceBase(s.worktree, s.baseBranch)
  }

  commit(id: string, message: string, files?: string[]): Promise<string> {
    return g.commitAll(this.get(id).worktree, message, files)
  }

  async addLearning(id: string, text: string): Promise<{ file: string; waiting?: boolean }> {
    const s = this.get(id)
    const team = this.teams.get(s.teamId)
    await team.refreshRules()
    const locked = team.lockReason(s.repoKey, s.repo)
    if (locked) throw new Error(`Not shared with ${team.name}: ${locked}`)
    const saved = await team.addLearning({ repo: s.repoKey, text: text.trim(), session: sharedTitle(s), agent: s.agent })
    return { file: await this.refreshLearnings(team.id, s.repoKey), waiting: saved.waiting }
  }

  async learnings(id: string) {
    const s = this.get(id)
    return approvedOnly(await this.teams.get(s.teamId).learnings(s.repoKey))
  }

  /** Called with the latest approved lessons of every project (see teamLessons). */
  async updateNews(lessons: Insights['lessons']): Promise<void> {
    const fresh = new Map<string, { teamId: string; repo: string }>()
    let changed = false
    for (const s of this.sessions) {
      if (s.agent === 'shell' || !this.live.has(s.id)) continue
      const teamId = this.teamOf(s)
      const news = this.news.update(s.id, lessons.filter((l) => l.teamId === teamId && l.repo === s.repoKey), { author: this.nameIn(teamId), session: sharedTitle(s) })
      const ids = (n: Session['news']) => (n ?? []).map((l) => l.id).join()
      if (ids(news) === ids(s.news)) continue
      if (news.some((n) => !s.news?.some((o) => o.id === n.id))) fresh.set(`${teamId}\n${s.repoKey}`, { teamId, repo: s.repoKey })
      s.news = news.length ? news : undefined
      if (!news.length) delete s.newsQueued
      changed = true
    }
    if (changed) this.changed()
    // So LEARNINGS.md and the vault hold them before anyone is told to look.
    await Promise.all([...fresh.values()].map((p) => this.refreshLearnings(p.teamId, p.repo).catch(() => undefined)))
  }

  /** Only after a finished turn: never mid-work, into a permission prompt, or onto something half typed. */
  private canTell(s: Session): boolean {
    return this.live.has(s.id) && s.status === 'waiting' && s.attention === 'done' && !this.news.hasDraft(s.id)
  }

  async sendNews(id: string): Promise<void> {
    const s = this.get(id)
    if (!s.news?.length) return
    if (this.canTell(s)) return this.tellNews(s)
    s.newsQueued = true
    this.changed()
  }

  private async tellNews(s: Session): Promise<void> {
    const news = s.news ?? []
    this.news.markSeen(s.id, news.map((n) => n.id))
    delete s.news
    delete s.newsQueued
    this.changed()
    if (!news.length) return
    this.write(s.id, newsNote(news))
    await new Promise((r) => setTimeout(r, 250))
    this.write(s.id, '\r')
  }

  /** Hides a session from teammates, or shows it again. Its team lessons are unaffected. */
  setHidden(id: string, hidden: boolean): void {
    const s = this.get(id)
    s.hidden = hidden || undefined
    this.changed()
    this.publishSoon()
    if (hidden && s.ticket) void this.teams.get(s.teamId).releaseClaims(s.id)
  }

  /**
   * Switches Remote Control for a Claude Code session, only between turns. On: `/remote-control` is typed. Off: the agent is
   * restarted without it and resumes its conversation (the CLI's own way off is a menu). A stopped agent just takes it
   * when it next starts.
   */
  async setRemoteControl(id: string, on: boolean): Promise<void> {
    const s = this.get(id)
    if (s.agent !== 'claude') throw new Error('Remote control works with Claude Code sessions only.')
    if (!!s.remoteControl === on) return
    s.remoteControl = on || undefined
    // Switched back before it was applied: the running agent is already in that state.
    const undone = s.remotePending
    delete s.remotePending
    if (!undone && this.live.has(id)) {
      if (this.canTell(s)) return this.applyRemote(s)
      s.remotePending = true
    }
    this.changed()
  }

  private async applyRemote(s: Session): Promise<void> {
    delete s.remotePending
    this.changed()
    if (!s.remoteControl) return this.restart(s.id)
    this.write(s.id, `/remote-control ${remoteName(s.title)}`)
    await new Promise((r) => setTimeout(r, 250))
    this.write(s.id, '\r')
  }

  /** What the orchestrator (queue, checks, overlaps) may do with sessions. */
  host(): Host {
    return {
      list: () => this.sessions,
      isLive: (id) => this.live.has(id),
      canTell: (s) => this.canTell(s),
      tell: async (id, line) => {
        this.write(id, line)
        await new Promise((r) => setTimeout(r, 250))
        this.write(id, '\r')
      },
      create: (input, from) => this.create(input, from),
      changed: () => this.changed(),
      teamDir: (teamId) => this.teams.get(teamId).dir
    }
  }

  /** Your comments on the diff go to a file in the worktree; the agent is told at the end of its turn, never during it. */
  async sendReview(id: string, raw: unknown): Promise<void> {
    const s = this.get(id)
    const added = cleanComments(raw)
    if (!added.length) throw new Error('Write a comment first.')
    if (s.agent === 'shell') throw new Error('A plain shell session has no agent to send comments to.')
    if (!this.live.has(s.id)) throw new Error('Resume the session first, then send your comments.')
    await g.excludeInRepo(s.repo, `/${REVIEW_FILE}`)
    // Comments the agent has not been told about yet stay in the file beside the new ones.
    const comments = [...(s.reviewQueued ?? []), ...added]
    writeOwnFile(join(s.worktree, REVIEW_FILE), reviewFile(comments))
    s.reviewQueued = comments
    this.changed()
    if (this.canTell(s)) await this.tellReview(s)
  }

  cancelReview(id: string): void {
    delete this.get(id).reviewQueued
    this.changed()
  }

  private async tellReview(s: Session): Promise<void> {
    const n = s.reviewQueued?.length
    delete s.reviewQueued
    this.changed()
    if (!n) return
    this.write(s.id, reviewNote(n))
    await new Promise((r) => setTimeout(r, 250))
    this.write(s.id, '\r')
  }

  private readonly discarded = new Map<string, string>()

  async discard(id: string, path: string): Promise<void> {
    this.discarded.set(id, await g.discardChange(this.get(id).worktree, path))
  }

  /** Puts back the last file discarded in this session. */
  async undoDiscard(id: string): Promise<void> {
    const patch = this.discarded.get(id)
    if (!patch) throw new Error('Nothing to undo.')
    await g.restoreChange(this.get(id).worktree, patch)
    this.discarded.delete(id)
  }

  cancelNews(id: string): void {
    delete this.get(id).newsQueued
    this.changed()
  }

  dismissNews(id: string): void {
    const s = this.get(id)
    this.news.markSeen(id, (s.news ?? []).map((n) => n.id))
    delete s.news
    delete s.newsQueued
    this.changed()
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
    const all = await this.projectLessons()
    return { changes, lessons: approvedOnly(all).slice(0, 30), suggested: await this.reviewCount() }
  }

  /** The team each session shares with (a session of a team you left falls back to Personal). */
  teamOf(s: Session): string {
    return this.teams.get(s.teamId).id
  }

  /** Your name in a team, as teammates see it. */
  nameIn(teamId: string): string {
    return this.teams.get(teamId).config.user
  }

  /** Approved lessons on the projects you have sessions in, per team, newest first. */
  async teamLessons(): Promise<Insights['lessons']> {
    return approvedOnly(await this.projectLessons())
  }

  /** Every lesson on those projects, whatever its status. */
  private async projectLessons(): Promise<Insights['lessons']> {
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

  /**
   * Review: what waits for a person, what is approved, the history and what each agent suggested. Every project of every
   * team, with or without a session on it here: agents elsewhere suggest lessons too.
   */
  async review(): Promise<ReviewView> {
    const items: ReviewItem[] = []
    const history: ReviewView['history'] = []
    for (const team of this.teams.all()) {
      const canReview = await team.canReview()
      const canErase = await team.canErase()
      const lessons = await team.learnings('all').catch(() => [] as Learning[])
      const queued = team.queuedIds()
      for (const l of lessons) items.push({ ...l, teamId: team.id, teamName: team.name, canReview: canReview && !queued.has(l.id), ...(canErase && !queued.has(l.id) ? { canErase } : {}), ...(queued.has(l.id) ? { queued: true } : {}) })
      for (const d of (await team.decisions('all').catch(() => [])).slice(-500)) history.push({ ...d, teamId: team.id, teamName: team.name, ...(canErase ? { canErase } : {}) })
    }
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    history.sort((a, b) => b.at.localeCompare(a.at))
    return {
      suggested: items.filter((l) => l.status === 'suggested'),
      approved: items.filter((l) => !l.status).slice(0, 200),
      history: history.slice(0, 500),
      tally: tally(history, items)
    }
  }

  /** Suggested lessons waiting in your teams: the badge. */
  async reviewCount(): Promise<number> {
    const all = await Promise.all(this.teams.all().map((t) => t.learnings('all').catch(() => [] as Learning[])))
    return all.flat().filter((l) => l.status === 'suggested').length
  }

  /** An admin erases words that should never have been stored. Sessions lose the lesson at once. */
  async erase(teamId: string, repo: string, kind: 'lesson' | 'history', id: string): Promise<ReviewView> {
    const team = this.teams.get(teamId)
    await team.erase(kind, id)
    await this.refreshLearnings(team.id, repo).catch(() => '')
    return this.review()
  }

  /** A person's decision on a lesson. Sessions get the new LEARNINGS.md at once. */
  async decide(teamId: string, repo: string, id: string, action: 'approve' | 'reject', text?: string, details?: LessonDetails, read?: string, readDetails?: LessonDetails): Promise<ReviewView> {
    const team = this.teams.get(teamId)
    if (!(await team.canReview())) throw new Error(`Only the admin of ${team.name} approves and rejects lessons`)
    const waiting = await team.decide(repo, id, action, text, details, read, readDetails)
    await this.refreshLearnings(team.id, repo).catch(() => '')
    return { ...(await this.review()), ...(waiting && { waiting }) }
  }

  /** After leaving a team: its sessions keep running, now private to this computer. */
  reassignOrphans(): void {
    let moved = false
    for (const s of this.sessions) {
      if (!this.teams.has(s.teamId)) {
        s.teamId = this.teams.teamFor(s.repoKey)
        // Its worktree reads the new team's folder from now on, not the lessons of the one you left.
        this.contextFor(s)
        moved = true
      }
    }
    if (moved) this.changed()
  }

  /** Sessions being archived. Nothing starts in one: its folder is on its way out, and nobody would see the agent. */
  private readonly archiving = new Map<string, Promise<boolean>>()

  /** A second call joins the first. When it fails, the session is as before and can be resumed. Answers whether a branch to delete is still there. */
  archive(id: string, deleteBranch: boolean): Promise<boolean> {
    const under = this.archiving.get(id)
    if (under) return under
    const done = this.remove(id, deleteBranch).finally(() => this.archiving.delete(id))
    this.archiving.set(id, done)
    return done
  }

  private async remove(id: string, deleteBranch: boolean): Promise<boolean> {
    const s = this.get(id)
    // A handoff under way must not start its new conversation either.
    this.stopped.add(id)
    // A start under way ends first: it must not write into the folder while it is removed.
    const started = this.starts.stop(id, 10_000)
    await this.stop(id)
    await started
    // A copy of what is about to go, first: it can be brought back from Settings. The link to the shared context goes
    // before the folder does, so deleting it can never reach into it. A branch that was here before the session stays.
    const branchLeft = await takeAway(HOME, s, deleteBranch && !s.borrowed, () => unlinkDir(join(s.worktree, LINK)))
    removeSessionFiles(HOME, s.id, s.worktree)
    this.profiles?.hub.forget(id)
    this.notes.delete(id)
    this.sessions = this.sessions.filter((x) => x.id !== id)
    this.changed()
    if (s.ticket) void this.teams.get(s.teamId).releaseClaims(s.id)
    return branchLeft
  }

  /** Worktrees that hold work but have no session, as after the session list was lost. */
  lost(): Promise<LostSession[]> {
    return lostSessions(WORKTREES, [...this.sessions.map((s) => s.worktree), ...this.creating])
  }

  /** Makes each lost worktree a session again, stopped, ready to resume. Returns how many. */
  async recoverLost(): Promise<number> {
    let count = 0
    for (const l of await this.lost()) {
      try {
        const key = await g.repoKey(l.repo)
        const branches = await g.listBranches(l.repo)
        let baseBranch = l.note.baseBranch ?? (branches.includes('main') ? 'main' : await g.currentBranch(l.repo))
        if (baseBranch === 'HEAD') baseBranch = (await g.git(l.repo, ['rev-parse', 'HEAD'])).trim()
        const teamId = l.note.teamId && this.teams.has(l.note.teamId) ? l.note.teamId : this.teams.teamFor(key, true)
        // Checked after the waiting above: a second click must not add it twice.
        if (this.sessions.some((s) => s.worktree === l.worktree)) continue
        // Without its note, a session stays hidden until you say otherwise: it may have been hidden before.
        const hidden = l.note.hidden ?? (l.note.agent ? false : teamId !== PERSONAL)
        this.sessions.push({
          id: this.sessions.some((s) => s.id === l.id) ? randomBytes(4).toString('hex') : l.id,
          title: l.title,
          ...((l.note.privateTitle || !l.note.agent) && { privateTitle: true }),
          ...(hidden && { hidden: true }),
          agent: l.note.agent ?? 'claude',
          ...(l.note.model && { model: l.note.model }),
          ...(l.note.profile && { profile: l.note.profile }),
          // A recovered helping session keeps its tools and asks before it acts, as before.
          ...(l.note.help && { help: l.note.help }),
          repo: l.repo,
          branch: l.branch,
          // A branch AgentDeck did not name is never deleted with the session.
          ...((l.note.borrowed || !l.branch.startsWith('agent/')) && { borrowed: true }),
          baseBranch,
          repoKey: key,
          teamId,
          worktree: l.worktree,
          createdAt: Date.now(),
          status: 'exited',
          ran: true
        })
        count++
      } catch (e) {
        console.error('recovering', l.worktree, e)
      }
    }
    if (count) this.changed()
    return count
  }

  /** The model Atomic Chat's engine holds is freed once no Atomic session runs. */
  private releaseEngine(): void {
    stopEngineSoon(() => this.sessions.some((s) => s.agent === 'atomic' && this.live.has(s.id)))
  }

  /** Ends a session's process and waits for it to exit (Windows keeps the folder locked until then). */
  private async stop(id: string): Promise<void> {
    const live = this.live.get(id)
    if (!live) return
    this.live.delete(id)
    // What it printed stays readable.
    this.notes.set(id, live.backlog.slice(-ENDED_LIMIT))
    const exited = new Promise<void>((resolve) => live.proc.onExit(() => resolve()))
    try {
      live.proc.kill()
    } catch {
      /* it exited a moment ago */
    }
    this.releaseEngine()
    const gone = await Promise.race([exited.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 3000))])
    if (!gone && process.platform !== 'win32') {
      // Ignored the hang-up: end it for sure.
      try {
        live.proc.kill('SIGKILL')
      } catch {
        /* already gone */
      }
      await Promise.race([exited, new Promise((r) => setTimeout(r, 2000))])
    }
  }

  /** Stops the agent; Resume starts it again where it left off. The worktree and branch stay. */
  async pause(id: string): Promise<void> {
    const s = this.get(id)
    void this.starts.stop(id)
    this.stopped.add(id)
    await this.stop(id)
    s.status = 'exited'
    delete s.exitCode
    const note = '\r\n\x1b[2m[stopped · Resume to continue]\x1b[0m\r\n'
    this.notes.set(id, (this.notes.get(id) ?? '') + note)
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
    this.disposed = true
    clearInterval(this.timer)
    clearInterval(this.branchTimer)
    clearInterval(this.subTimer)
    clearTimeout(this.branchFirst)
    clearInterval(this.teamTimer)
    clearTimeout(this.publishTimer)
    for (const l of this.live.values()) {
      try {
        l.proc.kill()
      } catch {
        /* exited a moment ago: the others still have to be stopped */
      }
    }
  }
}

/** The setup command, then the agent (or, for a shell session, a shell that stays open). A failed setup still starts it. */
export function withSetup(setup: string, cmd?: string): string {
  if (cmd) return `${setup}; ${cmd}`
  return process.platform === 'win32' ? `${setup}; powershell -NoLogo` : `${setup}; exec ${quoteArg(userShell())} -l -i`
}
