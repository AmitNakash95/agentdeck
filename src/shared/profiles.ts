/**
 * Profiles: your own named setup on top of an agent CLI (instructions, model, your agents, MCP servers, skills, token
 * savers, permissions, hooks, the setup and check commands). A profile adds to your normal setup and is yours only:
 * nothing of it is read from a repository. See docs/design/profiles.md.
 */

import type { SkillFile } from './types'

export interface ProfileSkill {
  name: string
  description: string
  files: SkillFile[]
}

export interface ProfileDef {
  id: string
  title: string
  instructions: string
  /** '' : the agent's default. */
  model: string
  /** Your agents (by id) put into every session of this profile. */
  agents: string[]
  /** One of your agents that checks the work before the session calls it done ('' : none). */
  reviewer: string
  /** MCP servers as JSON, the `{"mcpServers": {...}}` shape Claude Code reads ('' : none). */
  mcp: string
  /** Only the MCP servers above: the ones you or the project configured are left out. */
  strictMcp: boolean
  skills: ProfileSkill[]
  /** Token savers (by id). */
  savers: string[]
  /** Permission rules added to yours, one per entry, e.g. "Bash(npm test:*)". */
  allow: string[]
  deny: string[]
  /** Claude Code hooks as JSON: the value of "hooks" in its settings ('' : none). */
  hooks: string
  /** Plain environment variables. Never secrets. */
  env: Record<string, string>
  /** Run in the new worktree before the agent starts, instead of the repository's. */
  setup: string
  /** The work must pass this before it counts as done, instead of the repository's. */
  check: string
  updatedAt: string
  /** The team server that keeps a private copy. */
  backupTeam?: string
}

export type ProfileInput = Omit<ProfileDef, 'id' | 'updatedAt'> & { id?: string }

export interface ProfileView extends ProfileDef {
  backupError?: string
}

export const PROFILE_LIMITS = { profiles: 50, title: 60, instructions: 40_000, json: 40_000, skills: 20, rules: 100, env: 40, command: 1000, total: 300_000 }

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
/** Names whose value is normally a secret. */
const SECRET = /key|token|secret|passw|credential|authorization|cookie/i
/** A value that only points at a variable in your own environment: ${NAME}, optionally after "Bearer ". */
const REFERENCE = /^(Bearer |Basic )?\$\{[A-Za-z_][A-Za-z0-9_]*\}$/
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/
const ID = /^[A-Za-z0-9-]{1,64}$/

const oneLine = (v: unknown) => String(v ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim()
const block = (v: unknown) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim()
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function parseObject(text: string, what: string): Record<string, unknown> {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (e) {
    throw new Error(`${what} is not valid JSON: ${(e as Error).message}`)
  }
  if (!object(data)) throw new Error(`${what} must be a JSON object.`)
  return data
}

function noSecrets(values: unknown, where: string): void {
  if (!object(values)) return
  for (const [name, value] of Object.entries(values))
    if (SECRET.test(name) && !REFERENCE.test(String(value)))
      throw new Error(`${where}: "${name}" looks like a secret, and a profile holds none. Set it in your own environment and write \${${name.replace(/[^A-Za-z0-9_]/g, '_').toUpperCase()}} here.`)
}

function cleanMcp(text: string): string {
  if (!text) return ''
  const data = parseObject(text, 'MCP servers')
  const servers = object(data.mcpServers) ? data.mcpServers : data
  for (const [name, server] of Object.entries(servers)) {
    if (name.startsWith('agentdeck-')) throw new Error(`MCP servers: names starting with "agentdeck-" are AgentDeck's own.`)
    if (!object(server) || (typeof server.command !== 'string' && typeof server.url !== 'string')) throw new Error(`MCP servers: "${name}" needs a "command" or a "url".`)
    noSecrets(server.env, `MCP server "${name}"`)
    noSecrets(server.headers, `MCP server "${name}"`)
  }
  return Object.keys(servers).length ? JSON.stringify({ mcpServers: servers }, null, 2) : ''
}

function cleanHooks(text: string): string {
  if (!text) return ''
  const data = parseObject(text, 'Hooks')
  const hooks = object(data.hooks) ? data.hooks : data
  for (const [event, entries] of Object.entries(hooks)) if (!Array.isArray(entries)) throw new Error(`Hooks: "${event}" must be a list, as in Claude Code's settings.`)
  return Object.keys(hooks).length ? JSON.stringify(hooks, null, 2) : ''
}

/**
 * A profile from the form, a server or a backup file, checked and cut to its limits; throws with the reason.
 * `skill` checks one skill's files and makes them inert text (see main/skills.ts).
 */
export function cleanProfile(input: unknown, skill: (s: unknown) => ProfileSkill, now = new Date().toISOString()): ProfileDef {
  const p = (input ?? {}) as Partial<Record<keyof ProfileDef, unknown>>
  const title = oneLine(p.title).slice(0, PROFILE_LIMITS.title)
  if (!title) throw new Error('Give the profile a name.')
  const instructions = block(p.instructions)
  if (instructions.length > PROFILE_LIMITS.instructions) throw new Error('The instructions are too long.')
  const model = oneLine(p.model)
  if (model && !MODEL.test(model)) throw new Error(`"${model}" is not a model name.`)
  const mcpText = block(p.mcp)
  const hookText = block(p.hooks)
  if (mcpText.length > PROFILE_LIMITS.json || hookText.length > PROFILE_LIMITS.json) throw new Error('The MCP servers or hooks are too long.')
  const skills = list(p.skills).map(skill)
  if (skills.length > PROFILE_LIMITS.skills) throw new Error(`A profile has at most ${PROFILE_LIMITS.skills} skills.`)
  if (new Set(skills.map((s) => s.name)).size !== skills.length) throw new Error('Two skills have the same name.')
  const ids = (v: unknown) => [...new Set(list(v).filter((x): x is string => typeof x === 'string' && ID.test(x)))].slice(0, 50)
  const rules = (v: unknown) => [...new Set(list(v).map(oneLine).filter(Boolean))].slice(0, PROFILE_LIMITS.rules).map((r) => r.slice(0, 500))
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(object(p.env) ? p.env : {})) {
    if (!ENV_NAME.test(name)) throw new Error(`"${name}" is not a variable name.`)
    if (name === 'PATH' || name.startsWith('AGENTDECK_')) throw new Error(`${name} is set by AgentDeck and cannot be changed by a profile.`)
    env[name] = oneLine(value).slice(0, 2000)
  }
  if (Object.keys(env).length > PROFILE_LIMITS.env) throw new Error(`A profile has at most ${PROFILE_LIMITS.env} variables.`)
  noSecrets(env, 'Variables')
  const def: ProfileDef = {
    id: typeof p.id === 'string' && ID.test(p.id) ? p.id : '',
    title,
    instructions,
    model,
    agents: ids(p.agents),
    reviewer: typeof p.reviewer === 'string' && ID.test(p.reviewer) ? p.reviewer : '',
    mcp: cleanMcp(mcpText),
    strictMcp: p.strictMcp === true,
    skills,
    savers: ids(p.savers),
    allow: rules(p.allow),
    deny: rules(p.deny),
    hooks: cleanHooks(hookText),
    env,
    setup: oneLine(p.setup).slice(0, PROFILE_LIMITS.command),
    check: oneLine(p.check).slice(0, PROFILE_LIMITS.command),
    updatedAt: typeof p.updatedAt === 'string' && !Number.isNaN(Date.parse(p.updatedAt)) ? p.updatedAt : now,
    ...(typeof p.backupTeam === 'string' && p.backupTeam && { backupTeam: p.backupTeam.slice(0, 64) })
  }
  if (JSON.stringify(def).length > PROFILE_LIMITS.total) throw new Error('This profile is too large. Remove or shorten a skill.')
  return def
}

/** Every command a profile can make this computer run, in words: shown before a copy from elsewhere is used. */
export function profileCommands(p: ProfileDef): string[] {
  const out: string[] = []
  if (p.setup) out.push(`Setup: ${p.setup}`)
  if (p.check) out.push(`Check: ${p.check}`)
  if (p.mcp) {
    const servers = (JSON.parse(p.mcp) as { mcpServers: Record<string, { command?: string; args?: unknown[]; url?: string }> }).mcpServers
    for (const [name, s] of Object.entries(servers)) out.push(`MCP server ${name}: ${s.command ? [s.command, ...(s.args ?? [])].join(' ') : s.url}`)
  }
  if (p.hooks) {
    // Whatever shape a hook takes, every command and address in it is listed.
    const walk = (event: string, v: unknown): void => {
      if (Array.isArray(v)) return v.forEach((x) => walk(event, x))
      if (!object(v)) return
      if (typeof v.command === 'string') out.push(`Hook ${event}: ${[v.command, ...list(v.args)].join(' ')}`)
      else if (typeof v.url === 'string') out.push(`Hook ${event}: sends to ${v.url}`)
      else if (typeof v.prompt === 'string') out.push(`Hook ${event}: asks a model "${oneLine(v.prompt).slice(0, 200)}"`)
      Object.values(v).forEach((x) => typeof x === 'object' && walk(event, x))
    }
    for (const [event, entries] of Object.entries(JSON.parse(p.hooks) as object)) walk(event, entries)
  }
  for (const rule of p.allow) out.push(`Runs without asking: ${rule}`)
  for (const [name, value] of Object.entries(p.env)) out.push(`Variable ${name}=${value}`)
  return out
}

/** The `--settings` file for a profile, or null when it sets no permissions or hooks. */
export function profileSettings(p: ProfileDef): string | null {
  const permissions = { ...(p.allow.length && { allow: p.allow }), ...(p.deny.length && { deny: p.deny }) }
  const settings = { ...(Object.keys(permissions).length && { permissions }), ...(p.hooks && { hooks: JSON.parse(p.hooks) as object }) }
  return Object.keys(settings).length ? JSON.stringify(settings, null, 2) : null
}
