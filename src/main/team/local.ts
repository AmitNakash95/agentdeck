import { appendFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Decision, Learning, Presence, LessonDetails } from '../../shared/types'
import { writeWhole } from '../safe-write'
import type { TeamBackend } from './backend'

const fileName = (repo: string) => repo.replace(/[^a-zA-Z0-9]+/g, '-') + '.jsonl'

/** A JSON-lines file. A line that will not parse (cut off by a crash) is skipped, not the whole file. */
function rows<T>(path: string): T[] {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return []
  }
  return text.split('\n').flatMap((line) => {
    try {
      return line ? [JSON.parse(line) as T] : []
    } catch {
      return []
    }
  })
}

/** Appends one row, on its own line even if the last write was cut off. */
function addRow(path: string, row: unknown): void {
  let cut = false
  try {
    const text = readFileSync(path, 'utf8')
    cut = !!text && !text.endsWith('\n')
  } catch {
    /* first row */
  }
  appendFileSync(path, `${cut ? '\n' : ''}${JSON.stringify(row)}\n`)
}

/** Learnings in ~/.agentdeck/team/learnings/<repo>.jsonl. Presence is only this machine's, so nothing to share. */
export class LocalBackend implements TeamBackend {
  readonly kind = 'local' as const
  private dir: string
  private decisionsDir: string

  constructor(home: string) {
    this.dir = join(home, 'team', 'learnings')
    this.decisionsDir = join(home, 'team', 'decisions')
    mkdirSync(this.dir, { recursive: true })
    mkdirSync(this.decisionsDir, { recursive: true })
  }

  async check(): Promise<void> {}

  async listLearnings(repo: string): Promise<Learning[]> {
    if (repo === 'all') {
      const files = readdirSync(this.dir).filter((f) => f.endsWith('.jsonl'))
      return files.flatMap((f) => this.read(f))
    }
    return this.read(fileName(repo))
  }

  private read(file: string): Learning[] {
    return rows<Learning>(join(this.dir, file))
  }

  async addLearning(learning: Learning, replace = false): Promise<void> {
    const file = fileName(learning.repo)
    const saved = this.read(file)
    if (saved.some((l) => l.id === learning.id)) {
      if (!replace) return
      const next = saved.map((l) => (l.id === learning.id ? learning : l))
      writeWhole(join(this.dir, file), next.map((l) => JSON.stringify(l) + '\n').join(''))
      return
    }
    addRow(join(this.dir, file), learning)
  }

  async decideLearning(id: string, action: 'approve' | 'reject', text?: string, details?: LessonDetails): Promise<void> {
    for (const f of readdirSync(this.dir).filter((x) => x.endsWith('.jsonl'))) {
      const found = this.read(f)
      const at = found.findIndex((l) => l.id === id)
      if (at < 0) continue
      const { status: _status, ...rest } = found[at]
      // Details given replace all of the old ones, so a field can be emptied.
      const { title: _t, source: _s, commit: _c, checkedOn: _d, repos: _r, topics: _o, ...bare } = rest
      found[at] = action === 'approve' ? { ...(details ? { ...bare, ...details } : rest), ...(text !== undefined ? { text } : {}) } : { ...rest, status: 'rejected' }
      writeWhole(join(this.dir, f), found.map((l) => JSON.stringify(l) + '\n').join(''))
      return
    }
    throw new Error('That lesson is not saved here any more')
  }

  private readDecisions(file: string): Decision[] {
    return rows<Decision>(join(this.decisionsDir, file))
  }

  async listDecisions(repo: string, since?: string): Promise<Decision[]> {
    const rows =
      repo === 'all'
        ? readdirSync(this.decisionsDir)
            .filter((f) => f.endsWith('.jsonl'))
            .flatMap((f) => this.readDecisions(f))
        : this.readDecisions(fileName(repo))
    return rows.filter((d) => !since || d.at >= since).sort((a, b) => a.at.localeCompare(b.at))
  }

  async addDecision(d: Decision): Promise<void> {
    const file = fileName(d.repo)
    if (this.readDecisions(file).some((x) => x.id === d.id)) return
    addRow(join(this.decisionsDir, file), d)
  }

  async upsertPresence(_rows: Presence[]): Promise<void> {}
  async removePresence(_ids: string[]): Promise<void> {}
  async listPresence(): Promise<Presence[]> {
    return []
  }
}
