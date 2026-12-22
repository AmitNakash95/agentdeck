import type { Session } from '../shared/types'

export const FIRST_PORT = 4100
export const PORTS_EACH = 10

/** The smallest slot no other session holds. */
export function freeSlot(sessions: Pick<Session, 'slot'>[]): number {
  const used = new Set(sessions.map((s) => s.slot))
  let n = 0
  while (used.has(n)) n++
  return n
}

/** Each session's own ports and a name suffix, so parallel worktrees do not fight over :3000 or one database. */
export function portEnv(s: Pick<Session, 'id' | 'slot'>): Record<string, string> {
  const slot = s.slot ?? 0
  return { AGENTDECK_SLOT: String(slot), AGENTDECK_PORT: String(FIRST_PORT + slot * PORTS_EACH), AGENTDECK_SUFFIX: `ad_${s.id}` }
}
