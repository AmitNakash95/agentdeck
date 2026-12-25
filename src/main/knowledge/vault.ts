import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { buildIndexes, digest, nameOf, projectDir } from './indexes'
import {
  MAX_BODY,
  MAX_TITLE,
  MANAGED,
  AGENT_TYPES,
  NOTE_TYPES,
  addSeen,
  cleanTags,
  cleanText,
  fileName,
  findSecret,
  hash,
  linkTarget,
  markSuperseded,
  oneLine,
  parseNote,
  renderNote,
  summary,
  type Note,
  type NoteType
} from './note'
import { Bm25, cosine, fuse, packVector, similarity, unpackVector } from './search'

/** Turns texts into vectors (a local model), or null when none is available. Never throws. */
export type Embedder = (texts: string[]) => Promise<number[][] | null>

export interface VaultOptions {
  embed?: Embedder
  /** Names the vectors, so another model starts from scratch. */
  model?: string
  now?: () => Date
}

/** Who and what a note is being saved from. */
export interface Context {
  project: string
  author: string
  agent: string
  session: string
  team?: string
  /** 'import': a team lesson coming in (duplicates are skipped quietly). */
  origin?: 'agent' | 'import'
  source?: string
  created?: string
  /** Skip rewriting the indexes (the caller does it once after many saves). */
  deferIndexes?: boolean
}

export interface SaveInput {
  title: string
  body: string
  type?: string
  tags?: unknown
  related?: unknown
  supersedes?: unknown
  /** Overrides the session's project; '' or 'general' for a note about no project. */
  project?: string
}

export interface SaveResult {
  status: 'created' | 'duplicate' | 'rejected'
  message: string
  name?: string
  path?: string
  related?: string[]
  possibleDuplicate?: string
}

export interface Hit {
  name: string
  title: string
  type: NoteType
  project: string
  tags: string[]
  status: string
  summary: string
  path: string
  score: number
}

/** A near-duplicate: three-word-run overlap this high, or vectors this close, and it is flagged for review. */
export const NEAR_TEXT = 0.45
export const NEAR_VECTOR = 0.92
const MIN_RELATED = 2
const MAX_FILES = 20_000
const MAX_FILE = 200_000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * The vault: `<dir>/AgentDeck/` inside an Obsidian vault (or any folder). Plain Markdown, one note per fact. All
 * writes happen here, under one lock, so several agents and the app can save at once. Nothing outside the folder is
 * ever read or written.
 */
export class Vault {
  readonly root: string
  private readonly meta: string
  private readonly now: () => Date

  constructor(
    readonly dir: string,
    private readonly opts: VaultOptions = {}
  ) {
    this.root = join(resolve(dir), 'AgentDeck')
    this.meta = join(this.root, '.agentdeck')
    this.now = opts.now ?? (() => new Date())
  }

  private today = () => this.now().toISOString().slice(0, 10)

  /** The vault folder must exist (we create AgentDeck/ in it, never the vault itself). */
  check(): string | null {
    try {
      return statSync(this.dir).isDirectory() ? null : `${this.dir} is not a folder.`
    } catch {
      return `${this.dir} does not exist.`
    }
  }

  private inside(rel: string): string {
    const p = resolve(this.root, rel)
    if (p !== this.root && !p.startsWith(this.root + sep)) throw new Error(`Refusing to touch ${rel}: it is outside the vault folder.`)
    return p
  }

  // ---- Reading -------------------------------------------------------------------------------------------------

  private walk(rel: string, out: string[]): void {
    let entries: string[]
    try {
      entries = readdirSync(this.inside(rel))
    } catch {
      return
    }
    for (const e of entries) {
      if (out.length >= MAX_FILES || e.startsWith('.')) continue
      const r = `${rel}/${e}`
      const st = lstatSync(this.inside(r))
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) this.walk(r, out)
      else if (st.isFile() && e.endsWith('.md') && e !== '_Index.md' && st.size <= MAX_FILE) out.push(r)
    }
  }

  /** Every note in Projects/ and General/ (generated files and anything that is not a note are skipped). */
  notes(): Note[] {
    const files: string[] = []
    this.walk('Projects', files)
    this.walk('General', files)
    const out: Note[] = []
    for (const f of files) {
      let text: string
      try {
        text = readFileSync(this.inside(f), 'utf8')
      } catch {
        continue
      }
      if (text.startsWith(MANAGED)) continue
      const n = parseNote(text, f, basename(f, '.md'))
      if (n) out.push(n)
    }
    return out
  }

  /** A note by its name, title, or path. */
  find(ref: string, notes = this.notes()): Note | null {
    const want = linkTarget(ref).toLowerCase()
    const p = oneLine(ref).toLowerCase()
    return notes.find((n) => nameOf(n).toLowerCase() === want || n.title.toLowerCase() === want || n.path?.toLowerCase() === p) ?? null
  }

  text(n: Note): string {
    return readFileSync(this.inside(n.path!), 'utf8')
  }

  // ---- Vectors (optional) --------------------------------------------------------------------------------------

  private vectorsFile = () => join(this.meta, 'vectors.json')
  private loadVectors(): Record<string, { h: string; v: string }> {
    try {
      const j = JSON.parse(readFileSync(this.vectorsFile(), 'utf8')) as { model?: string; items?: Record<string, { h: string; v: string }> }
      return j.model === (this.opts.model ?? '') && j.items ? j.items : {}
    } catch {
      return {}
    }
  }
  private saveVectors(items: Record<string, { h: string; v: string }>): void {
    this.atomic(this.vectorsFile(), JSON.stringify({ model: this.opts.model ?? '', items }))
  }
  private static textOf = (n: Pick<Note, 'title' | 'tags' | 'body'>) => `${n.title}\n${n.tags.join(' ')}\n${n.body}`.slice(0, 6000)

  /**
   * Embeds the notes that have no up-to-date vector. Returns how many notes have one afterwards, or null when no
   * model is available (search then uses words only).
   */
  async reindex(): Promise<number | null> {
    if (!this.opts.embed) return null
    const notes = this.notes()
    // An empty vault still tells whether a model is there.
    if (!notes.length) return (await this.opts.embed(['probe'])) ? 0 : null
    const items = this.loadVectors()
    const todo = notes.filter((n) => items[n.id]?.h !== hash(Vault.textOf(n)))
    for (let i = 0; i < todo.length; i += 16) {
      const batch = todo.slice(i, i + 16)
      const vecs = await this.opts.embed(batch.map(Vault.textOf))
      if (!vecs || vecs.length !== batch.length) return null
      batch.forEach((n, j) => (items[n.id] = { h: hash(Vault.textOf(n)), v: packVector(vecs[j]) }))
    }
    const ids = new Set(notes.map((n) => n.id))
    for (const id of Object.keys(items)) if (!ids.has(id)) delete items[id]
    mkdirSync(this.meta, { recursive: true })
    this.saveVectors(items)
    return notes.length
  }

  // ---- Search --------------------------------------------------------------------------------------------------

  async search(query: string, o: { project?: string; limit?: number; superseded?: boolean } = {}): Promise<Hit[]> {
    const q = oneLine(query).slice(0, 500)
    if (!q) return []
    const pool = this.notes().filter((n) => o.superseded || n.status !== 'superseded')
    const byId = new Map(pool.map((n) => [n.id, n]))
    const bm = new Bm25(pool.map((n) => ({ id: n.id, title: n.title, tags: n.tags, body: n.body })))
    const words = bm.search(q, 50)
    const lists = [words.map((h) => h.id)]
    const sem = await this.semantic(q, pool)
    if (sem) lists.push(sem)
    const limit = Math.min(Math.max(o.limit ?? 8, 1), 30)
    const boost = (n: Note) => (o.project && n.project === o.project ? 1.5 : 1)
    return fuse(lists)
      .map((h) => ({ n: byId.get(h.id)!, score: h.score * boost(byId.get(h.id)!) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ n, score }) => this.hit(n, score))
  }

  private hit(n: Note, score: number): Hit {
    return { name: nameOf(n), title: n.title, type: n.type, project: n.project, tags: n.tags, status: n.status, summary: summary(n), path: n.path!, score: Math.round(score * 1e4) / 1e4 }
  }

  private async semantic(q: string, pool: Note[]): Promise<string[] | null> {
    if (!this.opts.embed) return null
    const items = this.loadVectors()
    if (!Object.keys(items).length) return null
    const qv = (await this.opts.embed([q]))?.[0]
    if (!qv) return null
    return pool
      .filter((n) => items[n.id])
      .map((n) => ({ id: n.id, s: cosine(qv, unpackVector(items[n.id].v)) }))
      .filter((x) => x.s > 0.3)
      .sort((a, b) => b.s - a.s)
      .slice(0, 50)
      .map((x) => x.id)
  }

  // ---- Writing -------------------------------------------------------------------------------------------------

  private atomic(file: string, text: string): void {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`
    writeFileSync(tmp, text)
    renameSync(tmp, file)
  }

  /** One writer at a time across processes: a lock folder, taken for a few seconds at most. */
  private async locked<T>(fn: () => Promise<T>): Promise<T> {
    const lock = join(this.meta, 'lock')
    mkdirSync(this.meta, { recursive: true })
    const until = Date.now() + 10_000
    for (;;) {
      try {
        mkdirSync(lock)
        break
      } catch {
        try {
          if (Date.now() - statSync(lock).mtimeMs > 30_000) rmSync(lock, { recursive: true, force: true })
        } catch {
          /* released meanwhile */
        }
        if (Date.now() > until) throw new Error('The vault is busy (another save is taking long). Try again.')
        await sleep(40)
      }
    }
    try {
      return await fn()
    } finally {
      rmSync(lock, { recursive: true, force: true })
    }
  }

  /** Writes every generated file that changed, and removes tag lists nobody uses any more. */
  private writeIndexes(notes: Note[]): void {
    const wanted = buildIndexes(notes)
    for (const [rel, text] of wanted) {
      const file = this.inside(rel)
      let have = ''
      try {
        have = readFileSync(file, 'utf8')
      } catch {
        /* new */
      }
      // A file of yours that happens to have this name is left alone.
      if (have !== text && (!have || have.startsWith(MANAGED))) this.atomic(file, text)
    }
    try {
      for (const f of readdirSync(this.inside('Topics'))) {
        const rel = `Topics/${f}`
        if (!wanted.has(rel) && readFileSync(this.inside(rel), 'utf8').startsWith(MANAGED)) rmSync(this.inside(rel))
      }
    } catch {
      /* no Topics yet */
    }
  }

  /** Rebuilds the generated files from the notes (after a note was edited or deleted by hand). */
  async refresh(): Promise<number> {
    return this.locked(async () => {
      const notes = this.notes()
      this.writeIndexes(notes)
      return notes.length
    })
  }

  /** The digest `.agentdeck/KNOWLEDGE.md` carries for a project. */
  digest(project: string): string {
    return digest(project, this.notes())
  }

  /**
   * Files one note: checks it, folds an exact repeat into the note that exists, flags a near copy for review, links
   * the notes it relates to, and rewrites the indexes. Never overwrites or rewrites a note that exists, except to add
   * a "seen again" line, and never drops a fact it was given.
   */
  async save(input: SaveInput, ctx: Context): Promise<SaveResult> {
    const bad = (message: string): SaveResult => ({ status: 'rejected', message })
    const title = oneLine(input.title).replace(/^#+\s*/, '')
    let body = cleanText(input.body)
    // Some agents send the two characters \n instead of a line break.
    if (!body.includes('\n') && body.includes('\\n')) body = body.replace(/\\n/g, '\n')
    if (!title) return bad('A note needs a title: the symptom or the rule, in a line.')
    if (title.length > MAX_TITLE) return bad(`The title is too long (${title.length} characters, at most ${MAX_TITLE}). Say it in a line; the detail goes in the body.`)
    body = body.replace(new RegExp(`^#\\s+${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\n`, 'i'), '').trim()
    if (!body) return bad('A note needs a body: when it applies, what to do, why, and how to check.')
    if (body.length > MAX_BODY) return bad(`The body is too long (${body.length} characters, at most ${MAX_BODY}). One fact per note: split it and link the notes.`)
    const secret = findSecret(`${title}\n${body}`)
    if (secret) return bad(`This looks like it contains ${secret}. Notes are shared and kept for years: describe where the secret lives instead of writing it down.`)
    const rawType = oneLine(input.type).toLowerCase()
    if (rawType && !(ctx.origin === 'import' ? NOTE_TYPES : AGENT_TYPES).includes(rawType as never)) return bad(`Unknown type "${rawType}". Use one of: ${AGENT_TYPES.join(', ')}.`)
    const type = (rawType || 'lesson') as NoteType
    const project = input.project === undefined ? ctx.project : /^(general|none)?$/i.test(oneLine(input.project)) ? '' : oneLine(input.project).toLowerCase()
    const tags = cleanTags(input.tags)

    if (this.check()) return bad(`${this.check()} Choose the vault again in AgentDeck's settings.`)
    return this.locked(async () => {
      const notes = this.notes()
      const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
      const same = notes.find((n) => n.project === project && (norm(n.title) === norm(title) || norm(n.body) === norm(body)))
      if (same) {
        if (ctx.origin !== 'import') {
          this.atomic(this.inside(same.path!), addSeen(this.text(same), `Seen again ${this.today()}${ctx.session ? ` (${ctx.session})` : ''}${ctx.author ? ` by ${ctx.author}` : ''}`, this.today()))
        }
        return { status: 'duplicate', name: nameOf(same), path: same.path, message: `Already saved as [[${nameOf(same)}]]${ctx.origin === 'import' ? '' : '; marked it as seen again instead of adding a copy'}.` }
      }

      // Near copies: reworded text, or (with a model) the same meaning.
      const text = `${title}\n${body}`
      const peers = notes.filter((n) => n.project === project && n.status !== 'superseded')
      const dup = peers.map((n) => ({ n, s: similarity(text, `${n.title}\n${n.body}`) })).sort((a, b) => b.s - a.s)[0]
      let possible = dup && dup.s >= NEAR_TEXT ? nameOf(dup.n) : ''
      let qv: number[] | undefined
      if (this.opts.embed) {
        qv = (await this.opts.embed([Vault.textOf({ title, tags, body })]))?.[0]
        const items = this.loadVectors()
        if (qv && !possible) {
          const best = peers.filter((n) => items[n.id]).map((n) => ({ n, s: cosine(qv!, unpackVector(items[n.id].v)) })).sort((a, b) => b.s - a.s)[0]
          if (best && best.s >= NEAR_VECTOR) possible = nameOf(best.n)
        }
      }

      // Related notes: words first, same project preferred.
      const bm = new Bm25(notes.map((n) => ({ id: n.id, title: n.title, tags: n.tags, body: n.body })))
      const byId = new Map(notes.map((n) => [n.id, n]))
      const found = bm
        .search(`${title} ${tags.join(' ')} ${body}`.slice(0, 2000), 12)
        .map((h) => ({ n: byId.get(h.id)!, s: h.score * (byId.get(h.id)!.project === project ? 1.5 : 1) }))
        .filter((h) => h.s >= MIN_RELATED && nameOf(h.n) !== possible)
        .sort((a, b) => b.s - a.s)
        .slice(0, 4)
        .map((h) => nameOf(h.n))
      const wished = (Array.isArray(input.related) ? input.related : []).map((r) => this.find(String(r), notes)).filter((n): n is Note => !!n).map(nameOf)
      const related = [...new Set([...wished, ...found])].slice(0, 6)
      if (possible && !related.includes(possible)) related.unshift(possible)

      const old = input.supersedes ? this.find(String(input.supersedes), notes) : null
      const used = new Set(notes.map((n) => nameOf(n).toLowerCase()))
      let name = fileName(title)
      for (let i = 2; used.has(name.toLowerCase()); i++) name = `${fileName(title)} (${i})`
      const rel = `${projectDir(project)}/${name}.md`
      const day = ctx.created && /^\d{4}-\d{2}-\d{2}/.test(ctx.created) ? ctx.created.slice(0, 10) : this.today()
      const note: Note = {
        id: `n-${randomBytes(3).toString('hex')}`,
        title,
        type,
        project,
        tags,
        status: 'active',
        created: day,
        updated: day,
        author: oneLine(ctx.author),
        agent: oneLine(ctx.agent),
        source: oneLine(ctx.source ?? (ctx.session ? `session: ${ctx.session}` : '')),
        related,
        supersedes: old ? nameOf(old) : '',
        share: '',
        team: oneLine(ctx.team),
        possibleDuplicate: possible,
        body,
        path: rel
      }
      const file = this.inside(rel)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, renderNote(note), { flag: 'wx' })
      if (old) this.atomic(this.inside(old.path!), markSuperseded(this.text(old), this.today()))
      if (!ctx.deferIndexes) this.writeIndexes(this.notes())
      if (qv) {
        const items = this.loadVectors()
        items[note.id] = { h: hash(Vault.textOf(note)), v: packVector(qv) }
        this.saveVectors(items)
      }
      return {
        status: 'created',
        name,
        path: rel,
        related,
        ...(possible ? { possibleDuplicate: possible } : {}),
        message: `Saved as [[${name}]]${related.length ? `, linked to ${related.map((r) => `[[${r}]]`).join(', ')}` : ''}.${possible ? ` It looks like [[${possible}]]: listed in Review.md for a person to merge.` : ''}${old ? ` Marked [[${nameOf(old)}]] as replaced.` : ''}`
      }
    })
  }

  /** Notes waiting for a person: possible duplicates and drafts. */
  review(): Note[] {
    return this.notes().filter((n) => n.possibleDuplicate || n.status === 'draft')
  }

  /**
   * Settles a note from Review. `keep`: it stays, the "possible duplicate" mark goes. `merge`: its note of origin gets a
   * "seen again" line and the copy moves to .agentdeck/merged/ (nothing is deleted; move it back to undo).
   */
  async resolve(ref: string, action: 'merge' | 'keep'): Promise<string> {
    return this.locked(async () => {
      const notes = this.notes()
      const n = this.find(ref, notes)
      if (!n) throw new Error(`No note named "${oneLine(ref)}".`)
      const target = n.possibleDuplicate ? this.find(n.possibleDuplicate, notes) : null
      const file = this.inside(n.path!)
      if (action === 'merge' && target) {
        const day = this.today()
        this.atomic(this.inside(target.path!), addSeen(this.text(target), `Merged ${day} from a copy: ${summary(n) || n.title}`, day))
        const dest = this.inside(`.agentdeck/merged/${basename(file)}`)
        mkdirSync(dirname(dest), { recursive: true })
        renameSync(file, dest)
      } else {
        this.atomic(file, this.text(n).replace(/^possible-duplicate:.*\n/m, '').replace(/^status: draft$/m, 'status: active'))
      }
      this.writeIndexes(this.notes())
      return action === 'merge' && target ? `Merged into [[${nameOf(target)}]].` : `Kept [[${nameOf(n)}]].`
    })
  }

  /** Tags already in use, most used first: the vocabulary imported lessons are matched against. */
  tagsInUse(notes = this.notes()): string[] {
    const count = new Map<string, number>()
    for (const n of notes) for (const t of n.tags) count.set(t, (count.get(t) ?? 0) + 1)
    return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t)
  }

  /** Writes `.agentdeck/KNOWLEDGE.md`-style text for a project into each target folder that exists. */
  writeDigest(project: string, targets: string[]): void {
    const text = this.digest(project)
    for (const t of targets) if (existsSync(t)) writeFileSync(join(t, 'KNOWLEDGE.md'), text)
  }
}
