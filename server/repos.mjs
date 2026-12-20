// Which repositories a team accepts. A rule is 'host/owner/name' (one repository) or 'host/owner/*' (every repository
// of that owner), in the same lowercase form as the app's repo keys. No rules means any repository.
import { normalizeRepo } from './mcp.mjs'

const PART = '[a-z0-9][a-z0-9._-]*'
const RULE = new RegExp(`^${PART}(/${PART})+(/\\*)?$`)

/** A rule from what an admin typed (a remote URL, host/owner/name or host/owner/*), or null if it is not one. */
export function normalizeRule(input) {
  const raw = String(input ?? '').trim()
  const wild = /\/\*$/.test(raw)
  const base = normalizeRepo(wild ? raw.slice(0, -2) : raw)
  const rule = wild ? `${base}/*` : base
  if (rule.length > 300 || !RULE.test(rule)) return null
  // host/owner/name needs at least three parts; host/owner/* at least two before the star.
  const parts = base.split('/').length
  return parts >= (wild ? 2 : 3) ? rule : null
}

/** Whether a repo key is accepted by these rules. */
export function accepts(rules, key) {
  if (!rules.length) return true
  const k = normalizeRepo(key)
  return rules.some((r) => (r.endsWith('/*') ? k.startsWith(r.slice(0, -1)) && k.length > r.length - 1 : k === r))
}

/** The rules as SQL arguments: exact repo keys, and LIKE patterns for owner rules (with _ and % escaped). */
export function ruleSql(rules) {
  return {
    exact: rules.filter((r) => !r.endsWith('/*')),
    like: rules.filter((r) => r.endsWith('/*')).map((r) => r.slice(0, -1).replace(/[\\_%]/g, (c) => `\\${c}`) + '_%')
  }
}

/** Each team's rules, read from the database and kept for a few seconds (several server instances may share one database). */
export class RepoRules {
  constructor(pool, ttl = 5_000) {
    this.pool = pool
    this.ttl = ttl
    this.cached = new Map()
  }

  async list(teamId) {
    const hit = this.cached.get(teamId)
    if (hit && Date.now() - hit.at <= this.ttl) return hit.rules
    const { rows } = await this.pool.query('select pattern from repo_rules where team_id = $1 order by pattern', [teamId])
    const rules = rows.map((r) => r.pattern)
    this.cached.set(teamId, { rules, at: Date.now() })
    return rules
  }

  forget(teamId) {
    this.cached.delete(teamId)
  }

  async accepts(key, teamId) {
    return accepts(await this.list(teamId), key)
  }
}

export const refusal = (key) =>
  `this team accepts only the repositories its admin listed, and ${normalizeRepo(key)} is not one of them`
