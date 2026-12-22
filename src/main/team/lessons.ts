import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { AgentId } from '../../shared/types'
import type { Extras } from '../commands'
import { quoteArg, which } from '../platform'
import { excludeInRepo } from '../git'

/** What one session needs to get its own save_lesson / team_lessons server. */
export interface Who {
  sessionId: string
  agent: AgentId
  repoKey: string
  worktree: string
  /** This session's team: its own folder (config, outbox, cache) and id in the Teams registry. */
  teamDir: string
  teamId: string
}

const HINT =
  "Save anything that cost you time to discover with save_lesson; a person reviews it first (Overview → Review) and it reaches future sessions once approved. team_lessons reads what's already approved for a project."

/**
 * The app's side of local lessons: the notes server every session starts (copied out of the app bundle to a plain
 * folder a `node` binary can read, since it cannot read an asar) and the flags that give each agent that server.
 * Unlike the knowledge vault, this has no setting and no opt-in: a session should always be able to suggest a
 * lesson to its own team, whichever backend that team uses (Personal, self-hosted or cloud).
 */
export class LessonsService {
  private readonly mcpDir: string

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
    let source: Buffer
    try {
      source = readFileSync(this.script)
    } catch {
      return null
    }
    const dest = join(this.mcpDir, 'lessons-mcp.js')
    mkdirSync(this.mcpDir, { recursive: true })
    try {
      if (readFileSync(dest).equals(source)) return dest
    } catch {
      /* not there yet */
    }
    writeFileSync(dest, source)
    return dest
  }

  /**
   * What to add to this session's agent command so it has save_lesson / team_lessons, or null (no node, no script, or
   * an agent that cannot take a server on its command line). Always on: there is no setting that turns this off.
   */
  async extras(w: Who): Promise<Extras | null> {
    if (w.agent !== 'claude' && w.agent !== 'ollama' && w.agent !== 'codex' && w.agent !== 'gemini') return null
    const script = this.installScript()
    const node = await this.findNode()
    if (!script || !node) return null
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
    const file = join(this.mcpDir, 'lessons', `${w.sessionId.replace(/[^\w-]/g, '')}.json`)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ mcpServers: { 'agentdeck-lessons': { command: node, args } } }, null, 2))
    return { flags: `--mcp-config ${quoteArg(file)}`, hint: HINT }
  }

  /** Merges this session's server into .gemini/settings.json under its own key, keeping whatever else (incl. the knowledge vault's own key) is already there. */
  private async writeGeminiSettings(worktree: string, node: string, args: string[]): Promise<boolean> {
    const file = join(worktree, '.gemini', 'settings.json')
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
