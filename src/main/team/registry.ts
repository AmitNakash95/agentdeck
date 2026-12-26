import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { readSaved, writeWhole } from '../safe-write'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { AtomicChat, Presence, Session, TeamConfig, TeamsView, TicketHolder } from '../../shared/types'
import { decodeInvite } from './invite'
import { Team } from './index'

export const PERSONAL = 'personal'

interface Registry {
  /** Your default name for new teams. */
  user: string
  /** Which team each repo was last used with, so new sessions on it go to the same team. */
  repoTeams: Record<string, string>
}

/**
 * Every team you are in. Each team is a Team over its own folder (~/.agentdeck/teams/<id>/: config.json, outbox,
 * cache); Personal is the local-only one and always exists. ~/.agentdeck/teams.json remembers your name and which
 * team each repo belongs to.
 */
export class Teams {
  private teams = new Map<string, Team>()
  /** A session's token counts for the team board, or null when you don't share them. */
  tokensFor: Team['tokensFor'] = () => null
  private registry: Registry
  private file: string
  private root: string

  constructor(private home: string) {
    this.file = join(home, 'teams.json')
    this.root = join(home, 'teams')
    mkdirSync(this.root, { recursive: true })
    this.registry = this.read()
    this.migrateSingleTeam()
    this.ensurePersonal()
    for (const id of readdirSync(this.root)) {
      if (existsSync(join(this.root, id, 'config.json'))) this.teams.set(id, new Team(home, join(this.root, id), id))
    }
  }

  private read(): Registry {
    const r = readSaved<Partial<Registry> | null>(this.file, null)
    return { user: r?.user || userInfo().username, repoTeams: r?.repoTeams ?? {} }
  }

  private save(): void {
    writeWhole(this.file, JSON.stringify(this.registry, null, 2))
  }

  /** Before multiple teams, the one team lived in ~/.agentdeck/config.json. Move it into teams/<id>/. */
  private migrateSingleTeam(): void {
    const legacy = join(this.home, 'config.json')
    if (!existsSync(legacy)) return
    let config: TeamConfig
    try {
      config = JSON.parse(readFileSync(legacy, 'utf8')) as TeamConfig
    } catch {
      return
    }
    this.registry.user = config.user || this.registry.user
    if (config.backend !== 'local') {
      const id = newId()
      const dir = join(this.root, id)
      mkdirSync(join(dir, 'team'), { recursive: true })
      renameSync(legacy, join(dir, 'config.json'))
      for (const f of ['outbox.json', 'cache']) {
        const from = join(this.home, 'team', f)
        if (existsSync(from)) renameSync(from, join(dir, 'team', f))
      }
      // Sessions and repos from before were all shared with this team.
      this.registry.repoTeams['*'] = id
    } else {
      renameSync(legacy, legacy.replace(/\.json$/, '.migrated.json'))
    }
    this.save()
  }

  private ensurePersonal(): void {
    const dir = join(this.root, PERSONAL)
    if (existsSync(join(dir, 'config.json'))) return
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ backend: 'local', user: this.registry.user }, null, 2))
  }

  get user(): string {
    return this.registry.user
  }

  private suggested = ''

  /** A better name to offer when joining or creating a team (your GitHub name), while you have not chosen one. */
  suggestUser(name: string): void {
    this.suggested = name.trim()
  }

  /** Personal first, then the others by name. */
  all(): Team[] {
    const rest = [...this.teams.values()].filter((t) => t.id !== PERSONAL).sort((a, b) => a.name.localeCompare(b.name))
    return [this.get(PERSONAL), ...rest]
  }

  get(id: string | undefined): Team {
    return this.teams.get(id ?? PERSONAL) ?? this.teams.get(PERSONAL)!
  }

  has(id: string | undefined): boolean {
    return !!id && this.teams.has(id)
  }

  view(): TeamsView {
    const user = (this.registry.user === userInfo().username && this.suggested) || this.registry.user
    return { user, teams: this.all().map((t) => t.summary()) }
  }

  /** The team new sessions on this repo go to: the one it was last used with. */
  /**
   * The team a repository was last used with, else Personal: a repository never seen before is shared with nobody
   * until you choose a team. legacy: also the team every repository went to before multiple teams (old sessions).
   */
  teamFor(repoKey: string, legacy = false): string {
    const id = this.registry.repoTeams[repoKey] ?? (legacy ? this.registry.repoTeams['*'] : undefined)
    return this.has(id) ? id! : PERSONAL
  }

  assign(repoKey: string, teamId: string): void {
    if (this.registry.repoTeams[repoKey] === teamId) return
    this.registry.repoTeams[repoKey] = teamId
    this.save()
  }

  /** Adds a team from a full config. Joining a server you are already in updates that team instead. */
  async add(config: TeamConfig): Promise<Team> {
    const same = (t: Team) => t.config.url === config.url && t.config.backend === config.backend && (t.config.ssh?.host ?? '') === (config.ssh?.host ?? '')
    const existing = this.all().find((t) => t.config.url && same(t))
    if (existing) {
      await existing.setConfig(config)
      return existing
    }
    const id = newId()
    const dir = join(this.root, id)
    const team = new Team(this.home, dir, id)
    try {
      await team.setConfig(config)
    } catch (e) {
      rmSync(dir, { recursive: true, force: true })
      throw e
    }
    this.teams.set(id, team)
    if (config.user) this.registry.user = config.user
    this.save()
    return team
  }

  async join(code: string, user: string): Promise<Team> {
    const i = decodeInvite(code)
    return this.add({ backend: i.kind, url: i.url, token: i.token, team: i.team, user: user.trim() || this.registry.user, ...(i.ssh ? { ssh: i.ssh } : {}) })
  }

  /** Forgets a team on this computer (the server and its data are untouched). */
  leave(id: string): void {
    if (id === PERSONAL || !this.teams.has(id)) return
    this.teams.get(id)?.close()
    rmSync(join(this.root, id), { recursive: true, force: true })
    this.teams.delete(id)
    for (const [repo, t] of Object.entries(this.registry.repoTeams)) if (t === id) delete this.registry.repoTeams[repo]
    this.save()
  }

  close(): void {
    for (const t of this.all()) t.close()
  }

  async flush(): Promise<void> {
    await Promise.all(this.all().map((t) => Promise.all([t.learnName(), t.flush().catch(() => 0)])))
  }

  /** Each team sees only its own sessions. */
  async publish(sessions: Session[]): Promise<void> {
    for (const t of this.all()) t.tokensFor = this.tokensFor
    await Promise.all(this.all().map((t) => t.publish(sessions.filter((s) => this.get(s.teamId).id === t.id))))
  }

  /**
   * Teammates' live sessions, per team, on every project of that team: people in AgentDeck and remote agents over
   * MCP, including projects you have no session on yet.
   */
  async publishChats(chats: AtomicChat[]): Promise<void> {
    await Promise.all(this.all().map((t) => (t.id === PERSONAL ? undefined : t.publishChats(chats.filter((c) => c.teamId === t.id)))))
  }

  async ticketHolders(): Promise<TicketHolder[]> {
    const held = await Promise.all(this.all().map((t) => (t.id === PERSONAL ? Promise.resolve([]) : t.ticketHolders())))
    return held.flat()
  }

  /** Teammates' live sessions, per team. */
  async presence(): Promise<Presence[]> {
    const rows = await Promise.all(this.all().map((t) => (t.id === PERSONAL ? Promise.resolve([]) : t.presence('all'))))
    return rows.flat()
  }
}

const newId = () => randomBytes(4).toString('hex')
