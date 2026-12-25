import { chmodSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { readSaved } from './safe-write'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Session } from '../shared/types'

/** Everything lives under ~/.agentdeck: state, worktrees and per-repo shared context. */
export const HOME = process.env.AGENTDECK_HOME ?? join(homedir(), '.agentdeck')
export const WORKTREES = join(HOME, 'worktrees')
export const CONTEXT = join(HOME, 'context')
const STATE = join(HOME, 'state.json')

// Private to you: worktrees, team tokens, cached lessons and snapshots live here. An existing folder is tightened too.
mkdirSync(HOME, { recursive: true, mode: 0o700 })
if (process.platform !== 'win32') {
  try {
    chmodSync(HOME, 0o700)
  } catch {
    /* not ours to change (e.g. a shared AGENTDECK_HOME): leave it */
  }
}
mkdirSync(WORKTREES, { recursive: true })
mkdirSync(CONTEXT, { recursive: true })

/** The folder name of a repo's context, from its key. */
export function contextSlug(repoKey: string): string {
  return repoKey.replace(/[^a-zA-Z0-9]+/g, '-')
}

export function loadSessions(): Session[] {
  try {
    const data = readSaved<{ sessions: Session[] }>(STATE, { sessions: [] })
    // Processes do not survive an app restart.
    return data.sessions.map((s) => ({ ...s, status: 'exited' as const }))
  } catch {
    return []
  }
}

export function saveSessions(sessions: Session[]): void {
  const tmp = `${STATE}.tmp`
  writeFileSync(tmp, JSON.stringify({ sessions }, null, 2))
  renameSync(tmp, STATE)
}
