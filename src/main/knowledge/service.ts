import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { AgentId, KnowledgeStatus, Settings } from '../../shared/types'
import { ollamaUrl, type Extras } from '../commands'
import { quoteArg, which } from '../platform'
import { excludeInRepo } from '../git'
import { ollamaEmbedder } from './embed'
import { ingestInbox } from './inbox'
import { importItems, lessonItems, referenceItems, type LessonLike, type Reference } from './lessons'
import type { Hit } from './vault'
import { nameOf } from './indexes'
import type { Note } from './note'
import { Vault } from './vault'

/** Who a session is, as its notes server needs to know. */
export interface Who {
  sessionId: string
  title: string
  agent: AgentId
  repoKey: string
  worktree: string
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
  /** Notes already shared with a team (by id). */
  private shared: Set<string>
  /** Decision notes already written to the project's decision history (by id). */
  private audited: Set<string>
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
    let st: { seen?: string[]; shared?: string[]; audited?: string[] } = {}
    try {
      st = JSON.parse(readFileSync(this.stateFile, 'utf8')) as typeof st
    } catch {
      /* first run */
    }
    this.seen = new Set(st.seen ?? [])
    this.shared = new Set(st.shared ?? [])
    this.audited = new Set(st.audited ?? [])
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
    let source: Buffer
    try {
      source = readFileSync(this.script)
    } catch {
      return null
    }
    const dest = join(this.mcpDir, 'knowledge-mcp.js')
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
   * What to add to this session's agent command so it has knowledge_search / knowledge_get / knowledge_save, or null
   * (vault off, no node, no script, or an agent that cannot take a server on its command line: Gemini reads the digest).
   */
  async extras(w: Who): Promise<Extras | null> {
    const s = this.settings()
    if (!s.knowledgeDir || (w.agent !== 'claude' && w.agent !== 'ollama' && w.agent !== 'codex' && w.agent !== 'gemini')) return null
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
    if (w.agent === 'gemini') {
      // Gemini CLI has no flag for it: its project settings file lists the server. Merged, never replaced, and kept out of git.
      if (!(await this.writeGeminiSettings(w.worktree, node, args))) return null
      return { flags: '', hint: '' }
    }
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

  private async writeGeminiSettings(worktree: string, node: string, args: string[]): Promise<boolean> {
    const file = join(worktree, '.gemini', 'settings.json')
    let cfg: { mcpServers?: Record<string, unknown> } = {}
    try {
      cfg = JSON.parse(readFileSync(file, 'utf8')) as typeof cfg
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return false
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return false // hand-written and not JSON: leave it alone
    }
    cfg.mcpServers = { ...(cfg.mcpServers ?? {}), 'agentdeck-knowledge': { command: node, args } }
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(cfg, null, 2))
    await excludeInRepo(worktree, '/.gemini/settings.json').catch(() => undefined)
    return true
  }

  private persist(): void {
    mkdirSync(dirname(this.stateFile), { recursive: true })
    writeFileSync(this.stateFile, JSON.stringify({ seen: [...this.seen].slice(-50_000), shared: [...this.shared].slice(-50_000), audited: [...this.audited].slice(-50_000) }))
  }

  /** Approved team lessons for a project become notes (once each); returns how many were added. Suggested ones wait for a person. */
  async importLessons(team: string, lessons: LessonLike[]): Promise<number> {
    const v = this.vault()
    if (!v || v.check()) return 0
    const r = await importItems(v, lessonItems(team, lessons), this.seen)
    this.seen = r.seen
    this.persist()
    return r.added
  }

  /** Team tools and skills become reference notes (once each). */
  async importReferences(refs: Reference[]): Promise<number> {
    const v = this.vault()
    if (!v || v.check() || !refs.length) return 0
    const r = await importItems(v, referenceItems(refs), this.seen)
    this.seen = r.seen
    this.persist()
    return r.added
  }

  /** Notes a person marked `share: team` that have not gone to the team yet. */
  pendingShares(): Note[] {
    const v = this.vault()
    if (!v || v.check()) return []
    return v.notes().filter((n) => n.share === 'team' && n.project && n.status === 'active' && !this.shared.has(n.id))
  }

  /**
   * Lessons an agent wrote straight into the vault (knowledge_save, or a file left in an inbox) that have not been saved
   * to the project's own team (or the local Personal store) yet. The vault is an extra copy, never the only one, so these
   * are sent on. Notes you wrote by hand (no agent) and lessons that came from the team (source `agentdeck-…`) are never included.
   */
  pendingLessons(): Note[] {
    const v = this.vault()
    if (!v || v.check()) return []
    return v.notes().filter((n) => n.type === 'lesson' && n.project && n.status === 'active' && !n.source.startsWith('agentdeck-') && !!n.agent && !this.shared.has(n.id))
  }

  /**
   * Project decisions: `type: decision` notes (an agent's knowledge_save, or yours) not yet written to the project's
   * decision history. Each is recorded once, as it was when first seen; later edits to the note are not.
   */
  pendingDecisions(): Note[] {
    const v = this.vault()
    if (!v || v.check()) return []
    return v.notes().filter((n) => n.type === 'decision' && n.project && n.status === 'active' && !this.audited.has(n.id))
  }

  markAudited(id: string): void {
    this.audited.add(id)
    this.persist()
  }

  /** Remember a note went to the team; `lessonId` is the team lesson it became, so it is not imported back as a second note. */
  markShared(id: string, lessonId?: string): void {
    this.shared.add(id)
    if (lessonId) this.seen.add(`agentdeck-lesson:${lessonId}`)
    this.persist()
  }

  /** Files whatever agents without the tools left in each inbox folder; returns how many files were looked at. */
  async inbox(project: string, dirs: string[]): Promise<number> {
    const v = this.vault()
    if (!v || v.check()) return 0
    let n = 0
    for (const d of dirs) n += await ingestInbox(v, join(d, 'inbox'), project)
    return n
  }

  async search(query: string, project?: string): Promise<Hit[]> {
    const v = this.vault()
    return v && !v.check() ? v.search(query, { project, limit: 12 }) : []
  }

  review(): { name: string; title: string; path: string; project: string; duplicateOf: string; draft: boolean }[] {
    const v = this.vault()
    if (!v || v.check()) return []
    return v.review().map((n) => ({ name: nameOf(n), title: n.title, path: n.path!, project: n.project, duplicateOf: n.possibleDuplicate, draft: n.status === 'draft' }))
  }

  async resolve(name: string, action: 'merge' | 'keep'): Promise<string> {
    const v = this.vault()
    if (!v || v.check()) throw new Error('The vault is not available.')
    return v.resolve(name, action)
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
