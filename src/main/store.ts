import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Session } from '../shared/types'

/** Everything lives under ~/.agentdeck: state, worktrees and per-repo shared context. */
export const HOME = process.env.AGENTDECK_HOME ?? join(homedir(), '.agentdeck')
export const WORKTREES = join(HOME, 'worktrees')
export const CONTEXT = join(HOME, 'context')
const STATE = join(HOME, 'state.json')

mkdirSync(WORKTREES, { recursive: true })
mkdirSync(CONTEXT, { recursive: true })

export function loadSessions(): Session[] {
  try {
    const data = JSON.parse(readFileSync(STATE, 'utf8')) as { sessions: Session[] }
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
