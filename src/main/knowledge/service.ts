import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { AgentId, KnowledgeStatus, Settings } from '../../shared/types'
import { ollamaUrl, type Extras } from '../commands'
import { quoteArg, which } from '../platform'
import { ollamaEmbedder } from './embed'
import { importLessons, type LessonLike } from './lessons'
import { Vault } from './vault'

/** Who a session is, as its notes server needs to know. */
export interface Who {
  sessionId: string
  title: string
  agent: AgentId
  repoKey: string
  author: string
  team: string
}

/**
 * The app's side of the knowledge vault: where it is (Settings), the notes server agents start (copied out of the app
 * bundle to a plain folder, since `node` cannot read an asar), the flags that give each agent that server, team lessons
 * flowing into notes, and the digests agents without the tools read.
 */
export class KnowledgeService {
  private seen: Set<string>
  private readonly stateFile: string
  private readonly mcpDir: string

  constructor(
    private readonly settings: () => Settings,
    home: string,
    /** The built knowledge-mcp.js. */
    private readonly script: string,
    private readonly findNode: () => Promise<string | null> = () => which('node')
  ) {
    this.stateFile = join(home, 'knowledge-state.json')
    this.mcpDir = join(home, 'mcp')
    try {
      this.seen = new Set((JSON.parse(readFileSync(this.stateFile, 'utf8')) as { seen?: string[] }).seen ?? [])
    } catch {
      this.seen = new Set()
    }
  }

  get enabled(): boolean {
    return !!this.settings().knowledgeDir
  }

  vault(): Vault | null {
    const s = this.settings()
    if (!s.knowledgeDir) return null
    const embed = s.knowledgeEmbeddings ? ollamaEmbedder(ollamaUrl(), s.knowledgeModel) : undefined
    return new Vault(s.knowledgeDir, embed ? { embed, model: s.knowledgeModel } : {})
  }

  /** The server script in a folder `node` can read. Returns its path, or null when the build has none. */
  installScript(): string | null {
    if (!existsSync(this.script)) return null
    const dest = join(this.mcpDir, 'knowledge-mcp.js')
    mkdirSync(this.mcpDir, { recursive: true })
    try {
      if (statSync(dest).size === statSync(this.script).size && readFileSync(dest, 'utf8') === readFileSync(this.script, 'utf8')) return dest
    } catch {
      /* not there yet */
    }
    writeFileSync(dest, readFileSync(this.script))
    return dest
  }

  /**
   * What to add to this session's agent command so it has knowledge_search / knowledge_get / knowledge_save, or null
   * (vault off, no node, no script, or an agent that cannot take a server on its command line: Gemini reads the digest).
   */
  async extras(w: Who): Promise<Extras | null> {
    const s = this.settings()
    if (!s.knowledgeDir || (w.agent !== 'claude' && w.agent !== 'ollama' && w.agent !== 'codex')) return null
    const script = this.installScript()
    const node = await this.findNode()
    if (!script || !node) return null
    const args = [
      script,
      '--vault', s.knowledgeDir,
      '--project', w.repoKey,
      '--author', w.author,
      '--agent', w.agent,
      '--session', w.title,
      '--team', w.team,
      ...(s.knowledgeEmbeddings ? ['--embed-url', ollamaUrl(), '--embed-model', s.knowledgeModel] : [])
    ]
    const hint =
      'The team’s handbook of fixes, gotchas and decisions is searchable with the knowledge_search tool (and .agentdeck/KNOWLEDGE.md lists the notes for this project): search it before debugging something odd or choosing an approach, and save what cost you time to discover with knowledge_save (one fact per note, never secrets).'
    if (w.agent === 'codex') {
      const toml = (v: unknown) => JSON.stringify(v)
      return {
        flags: `-c ${quoteArg(`mcp_servers.agentdeck-knowledge.command=${toml(node)}`)} -c ${quoteArg(`mcp_servers.agentdeck-knowledge.args=${toml(args)}`)}`,
        hint
      }
    }
    const file = join(this.mcpDir, 'sessions', `${w.sessionId.replace(/[^\w-]/g, '')}.json`)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ mcpServers: { 'agentdeck-knowledge': { command: node, args } } }, null, 2))
    return { flags: `--mcp-config ${quoteArg(file)}`, hint }
  }

  /** Team lessons for a project become notes (once each); returns how many were added. */
  async importLessons(team: string, lessons: LessonLike[]): Promise<number> {
    const v = this.vault()
    if (!v || v.check()) return 0
    const r = await importLessons(v, team, lessons, this.seen)
    this.seen = r.seen
    mkdirSync(dirname(this.stateFile), { recursive: true })
    writeFileSync(this.stateFile, JSON.stringify({ seen: [...this.seen].slice(-50_000) }))
    return r.added
  }

  /** `.agentdeck/KNOWLEDGE.md` for a project, in each of its context folders. */
  writeDigest(repoKey: string, dirs: string[]): void {
    const v = this.vault()
    if (v && !v.check()) v.writeDigest(repoKey, dirs)
  }

  async status(): Promise<KnowledgeStatus> {
    const s = this.settings()
    const base: KnowledgeStatus = { enabled: !!s.knowledgeDir, dir: s.knowledgeDir, notes: 0, projects: 0, agentsReady: false, embeddings: s.knowledgeEmbeddings ? 'unavailable' : 'off' }
    const v = this.vault()
    if (!v) return base
    const problem = v.check()
    if (problem) return { ...base, problem }
    const notes = v.notes()
    const agentsReady = !!(this.installScript() && (await this.findNode()))
    let embedded: number | undefined
    let embeddings = base.embeddings
    if (s.knowledgeEmbeddings) {
      embedded = (await v.reindex()) ?? undefined
      embeddings = embedded === undefined ? 'unavailable' : 'ready'
    }
    return { ...base, notes: notes.length, projects: new Set(notes.map((n) => n.project)).size, agentsReady, embeddings, embedded, ...(!agentsReady ? { problem: 'Agents need `node` on your PATH to use the notes tools.' } : {}) }
  }

  /** Rebuilds the generated index files (after notes were edited or deleted in Obsidian). */
  async sync(): Promise<void> {
    const v = this.vault()
    if (v && !v.check()) await v.refresh()
  }
}
