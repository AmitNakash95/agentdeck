// Workspace rules for the team server: which team a request is for, the person's role there, and named, expiring
// credentials. Pure functions (no database), so they are tested on their own; index.mjs holds the SQL.

export const DEFAULT_TEAM = 'default'

/** An error with an HTTP status, for the rules below (index.mjs turns it into a response). */
export class RuleError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/**
 * The team a request is for, and the person's role in it.
 *
 * - header: the AgentDeck-Team header (a team id or name), if the client sent one.
 * - Without a header: the default team when the person is in it, else their only team. Old app versions and invite
 *   codes carry no team, and keep working this way. A person in several teams must say which.
 * - An agent credential is bound to one team and may not ask for another.
 * - The workspace owner (the server's admin token) may act in any team, as its admin.
 *
 * teams: [{id, name}]; memberships: [{team, role}] (the person's own); returns {team, role}.
 */
export function resolveTeam({ teams, memberships, owner = false, agentTeam, header }) {
  const wanted = String(header ?? '').trim()
  const find = (v) => teams.find((t) => t.id === v) ?? teams.find((t) => t.name.toLowerCase() === v.toLowerCase())
  if (agentTeam) {
    const bound = teams.find((t) => t.id === agentTeam)
    if (!bound) throw new RuleError(403, 'this credential belongs to a team that no longer exists')
    if (wanted && find(wanted)?.id !== bound.id) throw new RuleError(403, `this credential belongs to ${bound.name} only`)
    // An agent acts for its person, so it stops when they leave the team, and it is never an admin.
    if (!memberships.some((x) => x.team === bound.id)) throw new RuleError(403, `the person this credential belongs to is no longer in ${bound.name}`)
    return { team: bound, role: 'member' }
  }
  if (wanted) {
    const t = find(wanted)
    if (!t) throw new RuleError(404, `no team ${wanted.slice(0, 80)} in this workspace`)
    if (owner) return { team: t, role: 'admin' }
    const m = memberships.find((x) => x.team === t.id)
    if (!m) throw new RuleError(403, `you are not in ${t.name}`)
    return { team: t, role: m.role }
  }
  if (owner) {
    const t = teams.find((x) => x.id === DEFAULT_TEAM) ?? teams[0]
    if (!t) throw new RuleError(404, 'this workspace has no teams')
    return { team: t, role: 'admin' }
  }
  const mine = teams.filter((t) => memberships.some((m) => m.team === t.id))
  const t = mine.find((x) => x.id === DEFAULT_TEAM) ?? (mine.length === 1 ? mine[0] : undefined)
  if (!t) {
    if (!mine.length) throw new RuleError(403, 'you are not in any team')
    throw new RuleError(400, `you are in several teams (${mine.map((x) => x.name).join(', ')}): send an AgentDeck-Team header`)
  }
  return { team: t, role: memberships.find((m) => m.team === t.id).role }
}

export const ROLES = new Set(['admin', 'member'])
export const KINDS = new Set(['device', 'agent'])

/** Days a new credential lasts when nobody says: a machine renews itself, an agent is reissued. */
export const DEFAULT_DAYS = { device: 30, agent: 90 }
export const MAX_DAYS = { device: 90, agent: 365 }
const DAY = 86_400_000

/** The expiry for a new credential: the default for its kind, never beyond the longest allowed. */
export function expiryFor(kind, days, now = Date.now()) {
  if (!KINDS.has(kind)) throw new RuleError(400, 'kind: device or agent')
  const d = days === undefined || days === null ? DEFAULT_DAYS[kind] : Number(days)
  if (!Number.isFinite(d) || d < 1 || d > MAX_DAYS[kind]) throw new RuleError(400, `days: 1 to ${MAX_DAYS[kind]} for ${kind} credentials`)
  return new Date(now + Math.floor(d) * DAY)
}

/** Whether a stored credential still works. */
export function usable(row, now = Date.now()) {
  return !row.revoked_at && (!row.expires_at || new Date(row.expires_at).getTime() > now)
}

/** Who may create which credential. A member makes agent credentials for themself; an admin makes any for a member. */
export function mayIssue({ role, agent, ownPerson }, kind, forSelf) {
  if (agent) return false
  if (role === 'admin') return true
  return forSelf && ownPerson && kind === 'agent'
}

/** A team id from a name: readable, and unique among the ids given. */
export function teamId(name, taken, random = () => Math.random().toString(36).slice(2, 6)) {
  const base = String(name).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'team'
  let id = base === DEFAULT_TEAM ? `${base}-${random()}` : base
  while (taken.includes(id)) id = `${base}-${random()}`
  return id
}
