import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Learning, Presence } from '../../shared/types'
import type { TeamBackend } from './backend'

const fileName = (repo: string) => repo.replace(/[^a-zA-Z0-9]+/g, '-') + '.jsonl'

/** Learnings in ~/.agentdeck/team/learnings/<repo>.jsonl. Presence is only this machine's, so nothing to share. */
export class LocalBackend implements TeamBackend {
  readonly kind = 'local' as const
  private dir: string

  constructor(home: string) {
    this.dir = join(home, 'team', 'learnings')
    mkdirSync(this.dir, { recursive: true })
  }

  async check(): Promise<void> {}

  async listLearnings(repo: string): Promise<Learning[]> {
    try {
      return readFileSync(join(this.dir, fileName(repo)), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Learning)
    } catch {
      return []
    }
  }

  async addLearning(learning: Learning): Promise<void> {
    appendFileSync(join(this.dir, fileName(learning.repo)), JSON.stringify(learning) + '\n')
  }

  async upsertPresence(_rows: Presence[]): Promise<void> {}
  async removePresence(_ids: string[]): Promise<void> {}
  async listPresence(): Promise<Presence[]> {
    return []
  }
}
