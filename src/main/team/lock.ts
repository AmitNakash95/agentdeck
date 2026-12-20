import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Locking repositories to teams, so a private repository never reaches the wrong team by accident.
 *
 * Two locks, and a session is shared only if both allow it:
 * - the team's: its admin lists the repositories the team accepts ('host/owner/name' or 'host/owner/*'); the team
 *   server refuses anything else, and AgentDeck checks first so nothing is sent;
 * - the repository's: a committed `.agentdeck.json` names the teams it may be shared with (by server address or
 *   team name); `"teams": []` keeps it Personal everywhere. Everyone who clones the repository gets the rule.
 */

export const PIN_FILE = '.agentdeck.json'

/** Whether a team's rules accept a repo key. No rules: any repository. */
export function acceptsRepo(rules: readonly string[], key: string): boolean {
  if (!rules.length) return true
  const k = key.toLowerCase()
  return rules.some((r) => (r.endsWith('/*') ? k.startsWith(r.slice(0, -1)) && k.length > r.length - 1 : k === r))
}

export interface RepoPin {
  /** Server addresses (host, or a URL) or team names this repository may be shared with. Empty: Personal only. */
  teams: string[]
  /** Set when the file could not be read as a pin: then nothing is shared (fail closed). */
  invalid?: string
}

/** The pin in a repository's root, or null when it has none. A file that is not a valid pin shares nothing. */
export function readPin(repoDir: string): RepoPin | null {
  let text: string
  try {
    text = readFileSync(join(repoDir, PIN_FILE), 'utf8')
  } catch {
    return null
  }
  try {
    const raw = JSON.parse(text) as { teams?: unknown }
    if (!Array.isArray(raw.teams) || raw.teams.some((t) => typeof t !== 'string')) throw new Error('"teams" must be a list of strings')
    return { teams: (raw.teams as string[]).map((t) => t.trim()).filter(Boolean) }
  } catch (e) {
    return { teams: [], invalid: `${PIN_FILE} is not valid (${(e as Error).message}), so this repository is shared with no team` }
  }
}

const hostOf = (s: string): string => {
  const t = s.trim().toLowerCase()
  try {
    return new URL(/^[a-z]+:\/\//.test(t) ? t : `https://${t}`).host
  } catch {
    return t
  }
}

/** Whether a pin allows a team, matched by its server's address or its name. Personal is always allowed. */
export function pinAllows(pin: RepoPin | null, team: { personal: boolean; name: string; url?: string }): boolean {
  if (!pin || team.personal) return true
  const host = team.url ? hostOf(team.url) : ''
  return pin.teams.some((t) => t.toLowerCase() === team.name.toLowerCase() || (!!host && hostOf(t) === host))
}

/** Why a team may not have a repository, or null when it may. */
export function lockReason(
  key: string,
  pin: RepoPin | null,
  team: { personal: boolean; name: string; url?: string; rules: readonly string[] }
): string | null {
  if (team.personal) return null
  if (pin?.invalid) return pin.invalid
  if (!pinAllows(pin, team))
    return pin!.teams.length
      ? `${PIN_FILE} in this repository allows only ${pin!.teams.join(', ')}; ${team.name} is not one of them`
      : `${PIN_FILE} in this repository keeps it Personal`
  if (!acceptsRepo(team.rules, key)) return `${team.name} accepts only the repositories its admin listed, and ${key} is not one of them`
  return null
}
