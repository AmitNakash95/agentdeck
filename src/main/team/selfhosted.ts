import type { AgentDef } from '../../shared/agents'
import type { ExportEvent } from '../../shared/activity-csv'
import type { ReviewAsk, Teammate } from '../../shared/asks'
import type { ProfileDef } from '../../shared/profiles'
import type { OldVersion, ContextEntry, ContextSet, Decision, Learning, Member, Presence, SharedTool, SkillFile, TeamInfo, TeamSkill, ToolDraft, WorkReport, LessonDetails, TeamLimits, TeamLimitsChange, ServerSettings, ServerSettingsChange } from '../../shared/types'
import type { Person, QueueReply, SharedQueue, SharedQueueDraft } from '../../shared/sharedqueue'
import { acceptingOllama, http, type AddResult, type Claim, type TeamBackend } from './backend'

/**
 * Talks to the AgentDeck team server (`server/`), wherever it runs: an office machine with Docker Compose,
 * Google Cloud Run (`deploy/gcp`), AWS ECS (`deploy/aws`) or Railway (`deploy/railway`). Same API everywhere.
 */
export class SelfHostedBackend implements TeamBackend {
  /** The server writes the history of lessons itself, from the token that made each change. */
  readonly auditsLessons = true
  private reviewKnown: Promise<boolean> | undefined
  silent = false

  /** url: the server's address, or a function that opens a way to it first (an SSH tunnel) and returns it. */
  constructor(
    private url: string | (() => Promise<string>),
    /** A token, or what keeps a rotating sign-in current (credentials.ts). */
    private auth: string | { token(base: string, rejected?: string): Promise<string> },
    readonly kind: 'selfhosted' | 'gcp' | 'aws' | 'railway' = 'selfhosted',
    private onClose?: () => void
  ) {}

  private async base(): Promise<string> {
    return (typeof this.url === 'string' ? this.url : await this.url()).replace(/\/+$/, '')
  }

  close(): void {
    this.onClose?.()
  }

  /** /health touches no database, so a server that is up answers it at once. */
  async alive(): Promise<boolean> {
    try {
      const res = await fetch(`${await this.base()}/health`, { redirect: 'error', signal: AbortSignal.timeout(3000) })
      await res.body?.cancel()
      return true
    } catch {
      return false
    }
  }

  private async call<T>(path: string, method = 'GET', body?: unknown, more?: Record<string, string>): Promise<T> {
    try {
      const out = await this.request<T>(path, method, body, more)
      this.silent = false
      return out
    } catch (e) {
      this.silent = !!(e as { timedOut?: boolean }).timedOut
      throw e
    }
  }

  private async request<T>(path: string, method: string, body?: unknown, more?: Record<string, string>): Promise<T> {
    const base = await this.base()
    const send = (token: string) =>
      http<T>(base + path, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...more },
        body: body === undefined ? undefined : JSON.stringify(body)
      })
    if (typeof this.auth === 'string') return send(this.auth)
    const token = await this.auth.token(base)
    try {
      return await send(token)
    } catch (e) {
      // The server refused it before its time (ended, or another computer rotated it): get a new one once.
      if ((e as { status?: number }).status !== 401) throw e
      const next = await this.auth.token(base, token)
      if (next === token) throw e
      return send(next)
    }
  }

  /** Ends this sign-in on the server. A long-lived token from an older setup has nothing to end. */
  async signOut(): Promise<void> {
    if (typeof this.auth !== 'string') await this.call('/v1/session', 'DELETE')
  }

  async check(): Promise<void> {
    await this.call('/v1/whoami')
  }

  agentToken(name: string): Promise<{ token: string }> {
    return this.call('/v1/agent-token', 'POST', { name })
  }

  whoami(): Promise<TeamInfo> {
    return this.call('/v1/whoami')
  }

  createMember(name: string): Promise<{ id: string; name: string; token: string }> {
    return this.call('/v1/members', 'POST', { name })
  }

  reinvite(id: string): Promise<{ id: string; name: string; token: string }> {
    return this.call('/v1/members/invite', 'POST', { id })
  }

  /** The team's whole history of work, page by page. */
  async workEvents(): Promise<ExportEvent[]> {
    const all: ExportEvent[] = []
    for (let after = 0; ; ) {
      const page = await this.call<{ events: ExportEvent[]; next: number; latest: number }>(`/v1/events?after=${after}&limit=1000`)
      all.push(...page.events)
      // A page can come back empty when its events are for repositories the team no longer accepts.
      if (page.next <= after || page.next >= page.latest) return all
      after = page.next
    }
  }

  teammates(): Promise<Teammate[]> {
    return this.call('/v1/teammates')
  }

  async askReview(ask: { to: string; repo: string; pr: string; title: string }): Promise<void> {
    await this.call('/v1/review-asks', 'POST', ask)
  }

  reviewAsks(): Promise<Omit<ReviewAsk, 'teamId' | 'teamName'>[]> {
    return this.call('/v1/review-asks')
  }

  async reviewDone(id: string): Promise<void> {
    await this.call('/v1/review-asks/done', 'POST', { id })
  }

  listMembers(): Promise<Member[]> {
    return this.call('/v1/members')
  }

  async revokeMember(id: string): Promise<void> {
    await this.call('/v1/members/revoke', 'POST', { id })
  }

  /** What a removed member's account leaves that is about them. */
  async eraseMember(id: string): Promise<void> {
    await this.call('/v1/members/erase', 'POST', { id })
  }

  async setMemberRole(id: string, role: 'admin' | 'member'): Promise<void> {
    await this.call('/v1/members/role', 'POST', { id, role })
  }

  /** Your own agents this server keeps a private copy of. */
  listAgents(): Promise<unknown[]> {
    return this.call('/v1/agents')
  }

  saveAgent(agent: AgentDef): Promise<unknown> {
    return this.call('/v1/agents', 'PUT', agent)
  }

  /** Your own profiles this server keeps a private copy of. */
  listProfiles(): Promise<unknown[]> {
    return this.call('/v1/profiles')
  }

  saveProfile(profile: ProfileDef): Promise<unknown> {
    return this.call('/v1/profiles', 'PUT', profile)
  }

  removeProfile(id: string): Promise<unknown> {
    return this.call('/v1/profiles/remove', 'POST', { id })
  }

  removeAgent(id: string): Promise<unknown> {
    return this.call('/v1/agents/remove', 'POST', { id })
  }

  /** A shared list, read page by page. An older server sends it whole. `key` puts the pages back in the order shown. */
  private async every<T>(path: string, key: (item: T) => string): Promise<T[]> {
    const all: T[] = []
    for (let after = ''; ; ) {
      const page = await this.call<T[] | { items: T[]; next: string | null }>(`${path}?page=${after}`)
      if (Array.isArray(page)) return page
      all.push(...page.items)
      if (!page.next || page.next <= after) return all.sort((a, b) => key(a).localeCompare(key(b)))
      after = page.next
    }
  }

  listSkills(): Promise<TeamSkill[]> {
    return this.every<TeamSkill>('/v1/skills', (s) => `${s.name} ${s.createdAt}`)
  }

  shareSkill(skill: { name: string; description: string; files: SkillFile[] }): Promise<{ id: string; status: TeamSkill['status'] }> {
    return this.call('/v1/skills', 'POST', skill)
  }

  async decideSkill(id: string, approve: boolean): Promise<void> {
    await this.call('/v1/skills/decide', 'POST', { id, approve })
  }

  async removeSkill(id: string): Promise<void> {
    await this.call('/v1/skills/remove', 'POST', { id })
  }

  listTools(): Promise<SharedTool[]> {
    return this.every<SharedTool>('/v1/tools', (t) => `${t.repoKey} ${t.name} ${t.createdAt}`)
  }

  shareTool(tool: ToolDraft & { repoKey: string; repoName: string }): Promise<{ id: string; status: SharedTool['status'] }> {
    return this.call('/v1/tools', 'POST', tool)
  }

  async decideTool(id: string, approve: boolean): Promise<void> {
    await this.call('/v1/tools/decide', 'POST', { id, approve })
  }

  async removeTool(id: string): Promise<void> {
    await this.call('/v1/tools/remove', 'POST', { id })
  }

  /** Initial context: approved sets for everyone, plus your own proposals (the admin sees every proposal). */
  listContext(): Promise<ContextEntry[]> {
    return this.every<ContextEntry>('/v1/context', (c) => `${c.scope} ${c.updatedAt}`)
  }

  /** The admin's set applies at once; a member's waits for the admin. */
  saveContext(set: ContextSet & { scope: string }): Promise<{ id: string; status: ContextEntry['status'] }> {
    return this.call('/v1/context', 'POST', set)
  }

  async decideContext(id: string, approve: boolean): Promise<void> {
    await this.call('/v1/context/decide', 'POST', { id, approve })
  }

  async removeContext(id: string): Promise<void> {
    await this.call('/v1/context/remove', 'POST', { id })
  }

  /** The token savers (built into the app) this team's admin switched on for everyone. */
  async listSavers(): Promise<string[]> {
    return (await this.call<{ savers: string[] }>('/v1/savers')).savers
  }

  /** Admin only: switches one saver on or off for the whole team. */
  async setSaver(id: string, on: boolean): Promise<string[]> {
    return (await this.call<{ savers: string[] }>('/v1/savers', 'POST', { id, on })).savers
  }

  async listRepoRules(): Promise<string[]> {
    return (await this.call<{ rules: string[] }>('/v1/repos')).rules
  }

  async addRepoRule(pattern: string): Promise<string[]> {
    return (await this.call<{ rules: string[] }>('/v1/repos', 'POST', { pattern })).rules
  }

  async removeRepoRule(pattern: string): Promise<string[]> {
    return (await this.call<{ rules: string[] }>('/v1/repos/remove', 'POST', { pattern })).rules
  }

  /**
   * Whether the server holds suggested lessons back. An older server ignores the status and would put a suggestion
   * straight into every session, so a suggestion is never sent to one: it waits here until the server is updated.
   */
  private reviewReady(): Promise<boolean> {
    return (this.reviewKnown ??= this.whoami().then(
      (i) => i.review === true,
      (e: Error) => {
        this.reviewKnown = undefined // unreachable now: ask again next time
        throw e
      }
    ))
  }

  async listLearnings(repo: string): Promise<Learning[]> {
    // review=1: suggested and rejected lessons too. Without it the server sends approved lessons only, so an older
    // AgentDeck reading this server never puts a suggestion into a session.
    if (repo !== 'all') return this.call(`/v1/learnings?review=1&repo=${encodeURIComponent(repo)}`)
    // Every lesson, page by page (the server pages by id). Stops on an empty page, or if a page repeats.
    const all: Learning[] = []
    const seen = new Set<string>()
    for (let after = ''; ; ) {
      const page = await this.call<Learning[]>(`/v1/learnings?all=1&review=1${after ? `&after=${encodeURIComponent(after)}` : ''}`)
      const fresh = page.filter((l) => !seen.has(l.id))
      if (!fresh.length) break
      for (const l of fresh) seen.add(l.id)
      all.push(...fresh)
      after = page.reduce((m, l) => (l.id > m ? l.id : m), after)
    }
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  async addLearning(learning: Learning, replace = false): Promise<AddResult | void> {
    if (learning.status && !(await this.reviewReady()))
      throw new Error('this team server is too old to hold suggested lessons back; update it (re-run its setup or deploy script)')
    const r = await acceptingOllama([learning], ([l]) =>
      this.call<AddResult | undefined>('/v1/learnings', 'POST', replace ? { ...l, replace: true } : l)
    )
    if (r?.skipped) return { skipped: r.skipped }
    return r?.waiting ? { waiting: true } : undefined
  }

  async setReviewBy(who: 'admin' | 'members'): Promise<void> {
    await this.call('/v1/settings/review', 'POST', { reviewBy: who })
  }

  async setSecondPerson(on: boolean): Promise<void> {
    await this.call('/v1/settings/review', 'POST', { secondPerson: on })
  }

  async limits(): Promise<TeamLimits> {
    return this.call('/v1/settings/limits')
  }

  async setLimits(change: TeamLimitsChange): Promise<TeamLimits> {
    return this.call('/v1/settings/limits', 'POST', change)
  }

  /** null where the server has nothing for every team: an older one, or a connection to a further team. */
  async serverSettings(): Promise<ServerSettings | null> {
    try {
      return await this.call<ServerSettings>('/v1/server')
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null
      throw e
    }
  }

  async setServerSettings(change: ServerSettingsChange): Promise<ServerSettings> {
    return this.call('/v1/server/settings', 'POST', change)
  }

  async decideLearning(id: string, action: 'approve' | 'reject', text?: string, details?: LessonDetails, read?: string, readDetails?: LessonDetails): Promise<{ waiting?: boolean }> {
    // An older server would answer ok and drop them.
    if (details && !(await this.whoami()).features?.includes('lessons')) throw new Error('this team server is too old to keep lesson details; update it (re-run its setup or deploy script)')
    const r = await this.call<{ waiting?: boolean } | undefined>('/v1/learnings/decide', 'POST', { id, action, ...(text !== undefined ? { text } : {}), ...(details ? { meta: details } : {}), ...(action === 'approve' && read !== undefined ? { read } : {}), ...(action === 'approve' && readDetails ? { readDetails } : {}) })
    return r?.waiting ? { waiting: true } : {}
  }

  async erase(kind: 'lesson' | 'history', id: string): Promise<void> {
    await this.call('/v1/erase', 'POST', { kind, id })
  }

  async listDecisions(repo: string, since?: string): Promise<Decision[]> {
    const from = since ? `&since=${encodeURIComponent(since)}` : ''
    if (repo !== 'all') return this.call(`/v1/decisions?repo=${encodeURIComponent(repo)}${from}`)
    const all: Decision[] = []
    const seen = new Set<string>()
    for (let after = ''; ; ) {
      const page = await this.call<Decision[]>(`/v1/decisions?all=1${from}${after ? `&after=${encodeURIComponent(after)}` : ''}`)
      const fresh = page.filter((d) => !seen.has(d.id))
      if (!fresh.length) break
      for (const d of fresh) seen.add(d.id)
      all.push(...fresh)
      after = page.reduce((m, d) => (d.id > m ? d.id : m), after)
    }
    return all.sort((a, b) => a.at.localeCompare(b.at))
  }

  async addDecision(decision: Decision): Promise<void> {
    await this.call('/v1/decisions', 'POST', decision)
  }

  listVersions(): Promise<OldVersion[]> {
    return this.call('/v1/versions')
  }

  async restoreVersion(kind: OldVersion['kind'], id: string): Promise<void> {
    await this.call('/v1/versions/restore', 'POST', { kind, id })
  }

  /** Teammates' claims; a server from before claims has none. */
  listClaims(): Promise<Claim[]> {
    return this.call('/v1/claims')
  }

  async releaseClaims(what: { ticket?: string; session?: string }): Promise<void> {
    await this.call('/v1/claims/release', 'POST', what)
  }

  listQueues(): Promise<{ me: string; people: Person[]; queues: SharedQueue[] }> {
    return this.call('/v1/queues')
  }

  saveQueue(draft: SharedQueueDraft & { by?: string }): Promise<{ id: string }> {
    return this.call('/v1/queues', 'POST', draft)
  }

  async removeQueue(id: string): Promise<void> {
    await this.call('/v1/queues/remove', 'POST', { id })
  }

  async claimTask(id: string, task: string): Promise<boolean> {
    return (await this.call<{ won: boolean }>('/v1/queues/claim', 'POST', { id, task })).won
  }

  async replyQueue(id: string, answer: QueueReply['answer'], hash: string, tasks: QueueReply['tasks'], reports: QueueReply['reports']): Promise<void> {
    await this.call('/v1/queues/reply', 'POST', { id, answer, hash, tasks, reports })
  }

  async reportWork(rows: WorkReport[]): Promise<void> {
    if (rows.length) await acceptingOllama(rows, (r) => this.call('/v1/work', 'PUT', r))
  }

  async stopSharingTokens(): Promise<void> {
    await this.call('/v1/work/tokens', 'DELETE')
  }

  /** Team help for the app (help.ts). `approval` is this computer's secret, without which the server only lets it read. */
  help<T>(path: string, approval: string | undefined, body?: unknown): Promise<T> {
    return this.call<T>(`/v1/help${path}`, body === undefined ? 'GET' : 'POST', body, approval ? { 'x-agentdeck-approval': approval } : undefined)
  }

  /** The Help page in the browser. */
  async helpLink(): Promise<string> {
    return `${await this.base()}/board#help`
  }

  async boardLink(name: string): Promise<string> {
    const { code } = await this.call<{ code: string }>('/v1/board/link', 'POST', { name })
    return `${await this.base()}/board#code=${encodeURIComponent(code)}`
  }

  async upsertPresence(rows: Presence[]): Promise<void> {
    if (rows.length) await acceptingOllama(rows, (r) => this.call('/v1/presence', 'PUT', r))
  }

  async removePresence(ids: string[]): Promise<void> {
    if (ids.length) await this.call('/v1/presence', 'DELETE', ids)
  }

  listPresence(repos: string[] | 'all', since: string): Promise<Presence[]> {
    const q = new URLSearchParams({ since })
    if (repos === 'all') q.set('all', '1')
    else for (const r of repos) q.append('repo', r)
    return this.call(`/v1/presence?${q}`)
  }
}
