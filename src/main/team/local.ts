import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Decision, Learning, Presence } from '../../shared/types'
import type { TeamBackend } from './backend'

const fileName = (repo: string) => repo.replace(/[^a-zA-Z0-9]+/g, '-') + '.jsonl'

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
    try {
      return readFileSync(join(this.dir, file), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Learning)
    } catch {
      return []
    }
  }

  async addLearning(learning: Learning, replace = false): Promise<void> {
    const file = fileName(learning.repo)
    const rows = this.read(file)
    if (rows.some((l) => l.id === learning.id)) {
      if (!replace) return
      const next = rows.map((l) => (l.id === learning.id ? learning : l))
      writeFileSync(join(this.dir, file), next.map((l) => JSON.stringify(l) + '\n').join(''))
      return
    }
    appendFileSync(join(this.dir, fileName(learning.repo)), JSON.stringify(learning) + '\n')
  }

  async decideLearning(id: string, action: 'approve' | 'reject', text?: string): Promise<void> {
    for (const f of readdirSync(this.dir).filter((x) => x.endsWith('.jsonl'))) {
      const rows = this.read(f)
      const at = rows.findIndex((l) => l.id === id)
      if (at < 0) continue
      const { status: _status, ...rest } = rows[at]
      rows[at] = action === 'approve' ? { ...rest, ...(text !== undefined ? { text } : {}) } : { ...rest, status: 'rejected' }
      writeFileSync(join(this.dir, f), rows.map((l) => JSON.stringify(l) + '\n').join(''))
      return
    }
    throw new Error('That lesson is not saved here any more')
  }

  private readDecisions(file: string): Decision[] {
    try {
      return readFileSync(join(this.decisionsDir, file), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Decision)
    } catch {
      return []
    }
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
    appendFileSync(join(this.decisionsDir, file), JSON.stringify(d) + '\n')
  }

  async upsertPresence(_rows: Presence[]): Promise<void> {}
  async removePresence(_ids: string[]): Promise<void> {}
  async listPresence(): Promise<Presence[]> {
    return []
  }
}
