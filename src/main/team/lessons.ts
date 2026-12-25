import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { staysInside } from '../safe-write'
import { dirname, join } from 'node:path'
import type { AgentId } from '../../shared/types'
import type { Extras } from '../commands'
import { quoteArg, which } from '../platform'
import { excludeInRepo } from '../git'
import { installMcpScript } from '../mcpscript'
import { LessonsHttp } from './http'
import type { Team } from './index'

/** What one session needs to get its own save_lesson / team_lessons server. */
export interface Who {
  sessionId: string
  agent: AgentId
  repoKey: string
  worktree: string
  /** This session's team, for the app to serve the tools itself when there is no `node`. */
  team?: Team
  /** This session's team: its own folder (config, outbox, cache) and id in the Teams registry. */
  teamDir: string
  teamId: string
}

const HINT =
  "Save anything that cost you time to discover with save_lesson; a person reviews it first (Tools → Lesson review) and it reaches future sessions once approved. team_lessons reads what's already approved for a project. parallel_work shows who else is editing this repository, recall searches what earlier sessions found, and propose_tasks splits a big job into parallel sessions (a person approves)."

/**
 * The app's side of local lessons: the notes server every session starts (copied out of the app bundle to a plain
 * folder a `node` binary can read, since it cannot read an asar) and the flags that give each agent that server.
 * Unlike the knowledge vault, this has no setting and no opt-in: a session should always be able to suggest a
 * lesson to its own team, whichever backend that team uses (Personal, self-hosted or cloud).
 */
export class LessonsService {
  private readonly mcpDir: string
  private readonly http = new LessonsHttp()

  constructor(
    private readonly home: string,
    /** The built lessons-mcp.js. */
    private readonly script: string,
    private readonly findNode: () => Promise<string | null> = () => which('node')
  ) {
    this.mcpDir = join(home, 'mcp')
  }

  /** The server script in a folder `node` can read. Returns its path, or null when the build has none. */
  installScript(): string | null {
    return installMcpScript(this.script, this.mcpDir)
  }

  /**
   * What to add to this session's agent command so it has save_lesson / team_lessons, or null (no node, no script, or
   * an agent that cannot take a server on its command line). Always on: there is no setting that turns this off.
   */
  async extras(w: Who): Promise<Extras | null> {
    if (w.agent !== 'claude' && w.agent !== 'ollama' && w.agent !== 'codex' && w.agent !== 'gemini') return null
    const script = this.installScript()
    const node = await this.findNode()
    if (!script || !node) return this.overHttp(w)
    const args = [script, '--home', this.home, '--team-dir', w.teamDir, '--team-id', w.teamId, '--repo', w.repoKey, '--agent', w.agent, '--session', w.sessionId]
    if (w.agent === 'gemini') {
      // Gemini CLI has no flag for it: its project settings file lists the server. Merged, never replaced, and kept out of git.
      if (!(await this.writeGeminiSettings(w.worktree, node, args))) return null
      return { flags: '', hint: '' }
    }
    if (w.agent === 'codex') {
      const toml = (v: unknown) => JSON.stringify(v)
      return {
        flags: `-c ${quoteArg(`mcp_servers.agentdeck-lessons.command=${toml(node)}`)} -c ${quoteArg(`mcp_servers.agentdeck-lessons.args=${toml(args)}`)}`,
        hint: HINT
      }
    }
    const file = this.sessionFile(w.sessionId)
    writeFileSync(file, JSON.stringify({ mcpServers: { 'agentdeck-lessons': { command: node, args } } }, null, 2))
    return { flags: `--mcp-config ${quoteArg(file)}`, hint: HINT }
  }

  /** No `node` on this machine (Claude Code's native installer brings none): the app serves the tools itself. */
  private async overHttp(w: Who): Promise<Extras | null> {
    if ((w.agent !== 'claude' && w.agent !== 'ollama') || !w.team) return null
    const server = await this.http.register(w.team, { repo: w.repoKey, agent: w.agent, session: w.sessionId })
    const file = this.sessionFile(w.sessionId)
    // The file holds this session's token: for this user only.
    writeFileSync(file, JSON.stringify({ mcpServers: { 'agentdeck-lessons': { type: 'http', ...server } } }, null, 2), { mode: 0o600 })
    chmodSync(file, 0o600)
    return { flags: `--mcp-config ${quoteArg(file)}`, hint: HINT }
  }

  private sessionFile(sessionId: string): string {
    const file = join(this.mcpDir, 'lessons', `${sessionId.replace(/[^\w-]/g, '')}.json`)
    mkdirSync(dirname(file), { recursive: true })
    return file
  }

  /** Merges this session's server into .gemini/settings.json under its own key, keeping whatever else (incl. the knowledge vault's own key) is already there. */
  private async writeGeminiSettings(worktree: string, node: string, args: string[]): Promise<boolean> {
    const file = join(worktree, '.gemini', 'settings.json')
    if (!staysInside(worktree, file)) return false // the repository links it somewhere else
    let cfg: { mcpServers?: Record<string, unknown> } = {}
    try {
      cfg = JSON.parse(readFileSync(file, 'utf8')) as typeof cfg
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return false
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return false // hand-written and not JSON: leave it alone
    }
    cfg.mcpServers = { ...(cfg.mcpServers ?? {}), 'agentdeck-lessons': { command: node, args } }
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(cfg, null, 2))
    await excludeInRepo(worktree, '/.gemini/settings.json').catch(() => undefined)
    return true
  }
}
