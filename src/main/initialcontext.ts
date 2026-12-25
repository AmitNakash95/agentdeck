import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { ContextEntry, ContextPreview, ContextSet, TeamContextView } from '../shared/types'
import { CONTEXT_FILE, TEAM_SCOPE, cleanSet, isProjectScope, normalizeScope, layerDir, layersFor, renderContext, type ContextLayer } from '../shared/context'
import type { Team } from './team'

/** What the team server offers for initial context (SelfHostedBackend implements it). */
export interface ContextServer {
  listContext(): Promise<ContextEntry[]>
  saveContext(set: ContextSet & { scope: string }): Promise<{ id: string; status: ContextEntry['status'] }>
  decideContext(id: string, approve: boolean): Promise<void>
  removeContext(id: string): Promise<void>
}

const TEAM_ID = /^[A-Za-z0-9_-]{1,64}$/

/**
 * Initial context sets per team, kept in <root>/<teamId>.json. For a team without a server (Personal, Supabase) the
 * file is the truth and stays on this computer. For a team server it is a copy of the approved sets, so sessions start
 * with the last known context when the server cannot be reached.
 *
 * Delivery never touches the repository: it writes INITIAL-CONTEXT.md and the attached files into the session's
 * .agentdeck/ folder (the team's context folder for that repository, linked into the worktree and kept out of git).
 */
export class InitialContext {
  constructor(private root: string) {
    mkdirSync(root, { recursive: true, mode: 0o700 })
  }

  private file(teamId: string): string {
    if (!TEAM_ID.test(teamId)) throw new Error('Bad team id')
    return join(this.root, `${teamId}.json`)
  }

  entries(teamId: string): ContextEntry[] {
    try {
      const raw = JSON.parse(readFileSync(this.file(teamId), 'utf8')) as { entries?: ContextEntry[] }
      if (!Array.isArray(raw.entries)) return []
      // Checked on every read: the copy of a team server's sets is only as trustworthy as that server.
      return raw.entries.flatMap((e) => {
        if (!e || typeof e.scope !== 'string' || typeof e.prompt !== 'string' || !Array.isArray(e.files)) return []
        try {
          return [{ ...e, ...cleanSet(e) }]
        } catch {
          return []
        }
      })
    } catch {
      return []
    }
  }

  private write(teamId: string, entries: ContextEntry[]): void {
    const file = this.file(teamId)
    const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`
    writeFileSync(tmp, JSON.stringify({ entries }, null, 2), { mode: 0o600 })
    renameSync(tmp, file)
  }

  /** The set in force for a scope ('team' or a repository key). */
  get(teamId: string, scope: string): ContextEntry | undefined {
    return this.entries(teamId).find((e) => e.scope === scope && e.status === 'approved')
  }

  /** A team without a server: its sets live here. Replaces the set of that scope. */
  saveLocal(teamId: string, rawScope: string, input: Parameters<typeof cleanSet>[0], author: string): ContextEntry {
    const scope = this.checkScope(rawScope)
    const set = cleanSet(input)
    const entry: ContextEntry = { ...set, scope, id: randomBytes(6).toString('hex'), author, updatedAt: new Date().toISOString(), status: 'approved', mine: true }
    this.write(teamId, [...this.entries(teamId).filter((e) => e.scope !== scope), entry])
    return entry
  }

  removeLocal(teamId: string, id: string): void {
    this.write(
      teamId,
      this.entries(teamId).filter((e) => e.id !== id)
    )
  }

  /** A team server: keep a copy of what it approved (proposals are not in force, so they are not kept). */
  cacheApproved(teamId: string, rows: ContextEntry[]): void {
    this.write(
      teamId,
      rows.filter((r) => r.status === 'approved')
    )
  }

  /** Forgets a team's sets on this computer (after leaving it). */
  forget(teamId: string): void {
    rmSync(this.file(teamId), { force: true })
  }

  private checkScope(scope: string): string {
    const s = normalizeScope(scope)
    if (s !== TEAM_SCOPE && !isProjectScope(s)) throw new Error('A project is written host/owner/name, for example github.com/acme/shop.')
    return s
  }

  /** The layers a session of this team on this repository receives. */
  layers(teamId: string, teamName: string, repoKey: string): ContextLayer[] {
    // 'team': only the team's own set (the settings screen's preview of it).
    const project = repoKey === TEAM_SCOPE ? undefined : this.get(teamId, repoKey)
    return layersFor(this.get(teamId, TEAM_SCOPE), project, { team: teamName, project: repoKey })
  }

  preview(teamId: string, teamName: string, repoKey: string): ContextPreview {
    const layers = this.layers(teamId, teamName, repoKey)
    return {
      text: renderContext(layers),
      layers: layers.map((l) => ({ label: l.label, chars: l.prompt.length, files: l.files.map((f) => ({ name: f.name, size: Buffer.byteLength(f.content) })) }))
    }
  }

  /**
   * Writes INITIAL-CONTEXT.md and the files into `dir` (a session's .agentdeck folder), replacing what an earlier
   * start left. Files are plain data: written without the execute bit, under names AgentDeck checked, in a folder of
   * their own. With no context, removes what an earlier start left. Returns whether the session has any.
   */
  deliver(teamId: string, teamName: string, repoKey: string, dir: string): boolean {
    const layers = this.layers(teamId, teamName, repoKey)
    const doc = join(dir, CONTEXT_FILE)
    const files = join(dir, 'initial')
    rmSync(files, { recursive: true, force: true })
    if (!layers.length) {
      rmSync(doc, { force: true })
      return false
    }
    for (const l of layers) {
      if (!l.files.length) continue
      const at = join(files, layerDir(l))
      mkdirSync(at, { recursive: true })
      for (const f of l.files) writeFileSync(join(at, f.name), f.content, { mode: 0o644 })
    }
    writeFileSync(doc, renderContext(layers))
    return true
  }

  // Teams ---------------------------------------------------------------------

  private static server(team: Team): ContextServer | null {
    const s = team.serverBackend() as (ReturnType<Team['serverBackend']> & Partial<ContextServer>) | null
    return s && typeof s.listContext === 'function' ? (s as unknown as ContextServer) : null
  }

  private syncedAt = new Map<string, number>()

  /** Refreshes the copy of a team server's approved sets, at most once per maxAge. Offline, or a server from before this: keeps the last copy. */
  async sync(team: Team, maxAge = 0): Promise<void> {
    const server = InitialContext.server(team)
    if (!server || Date.now() - (this.syncedAt.get(team.id) ?? 0) < maxAge) return
    this.syncedAt.set(team.id, Date.now())
    const rows = await server.listContext().catch(() => null)
    if (rows) this.cacheApproved(team.id, rows)
  }

  /** The sets of every team, for the settings screen. `repos`: the projects you have sessions on, per team. */
  async view(teams: Team[], repos: (teamId: string) => string[]): Promise<TeamContextView[]> {
    return Promise.all(
      teams.map(async (t): Promise<TeamContextView> => {
        const server = InitialContext.server(t)
        const personal = t.config.backend === 'local'
        const base = { teamId: t.id, teamName: t.name, personal, shared: !!server, admin: true }
        let entries = this.entries(t.id)
        let error: string | undefined
        let admin = true
        if (server) {
          try {
            const [info, rows] = await Promise.all([t.info(), server.listContext()])
            admin = info?.role === 'admin'
            entries = rows
            this.cacheApproved(t.id, rows)
          } catch (e) {
            const m = (e as Error).message
            admin = false
            error = / 404/.test(m) ? 'this team server is older than initial context. Run its setup again to update it (lessons and members are kept).' : m
          }
        }
        const known = new Set([...repos(t.id), ...entries.filter((e) => e.scope !== TEAM_SCOPE).map((e) => e.scope)])
        return { ...base, admin, entries, repos: [...known].sort(), ...(error ? { error } : {}) }
      })
    )
  }

  async save(team: Team, rawScope: string, input: Parameters<typeof cleanSet>[0], author: string): Promise<void> {
    const scope = this.checkScope(rawScope)
    const set = cleanSet(input)
    const server = InitialContext.server(team)
    if (server) {
      await server.saveContext({ ...set, scope })
      await this.sync(team)
    } else this.saveLocal(team.id, scope, set, author)
  }

  async remove(team: Team, id: string): Promise<void> {
    const server = InitialContext.server(team)
    if (server) {
      await server.removeContext(id)
      await this.sync(team)
    } else this.removeLocal(team.id, id)
  }

  async decide(team: Team, id: string, approve: boolean): Promise<void> {
    const server = InitialContext.server(team)
    if (!server) throw new Error('Approving needs a team server.')
    await server.decideContext(id, approve)
    await this.sync(team)
  }
}


