import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { cleanProfile, profileSettings, PROFILE_LIMITS, type ProfileDef, type ProfileSkill, type ProfileView } from '../shared/profiles'
import { SAVERS } from './savers'
import { cleanSkill, inertSkillFile, skillDescription } from './skills'
import { quoteArg } from './platform'
import { readSaved, writeWhole } from './safe-write'

/** A profile's skill: checked like a team skill, and text only (no hooks or pre-approved tools of its own). */
export function profileSkill(raw: unknown): ProfileSkill {
  const s = cleanSkill((raw ?? {}) as { name?: unknown; description?: unknown; files?: unknown })
  const files = s.files.map((f) => ({ path: f.path, content: inertSkillFile(f.path, f.content) }))
  return { name: s.name, description: s.description || skillDescription(files.find((f) => f.path === 'SKILL.md')!.content), files }
}

export const readProfile = (raw: unknown, now?: string): ProfileDef => cleanProfile(raw, profileSkill, now)

interface Saved {
  profiles: ProfileView[]
  /** Server copies still to delete. */
  removals: { id: string; teamId: string }[]
}

export interface ProfileServer {
  listProfiles(): Promise<unknown[]>
  saveProfile(p: ProfileDef): Promise<unknown>
  removeProfile(id: string): Promise<unknown>
}

/** What a session gets from its profile. */
export interface ProfileLaunch {
  /** Added to the agent's command line, already shell-quoted. */
  flags: string
  /** A folder of token saver commands to put first on PATH. */
  bin?: string
  env: Record<string, string>
}

const sha = (p: ProfileDef) => createHash('sha256').update(JSON.stringify({ ...p, updatedAt: '', backupTeam: '' })).digest('hex')

/**
 * Your profiles. The copy on this computer is the primary one; a team server keeps a private copy when you ask it to.
 * What a session needs is written under runsDir/<session id>, never into the repository.
 */
export class ProfileHub {
  private state: Saved

  constructor(
    private file: string,
    private runsDir: string,
    private server: (teamId: string) => ProfileServer | null
  ) {
    const s = readSaved<Partial<Saved>>(file, {})
    this.state = { profiles: Array.isArray(s.profiles) ? s.profiles : [], removals: Array.isArray(s.removals) ? s.removals : [] }
  }

  private persist(): void {
    writeWhole(this.file, JSON.stringify(this.state, null, 2), 0o600)
  }

  list(): ProfileView[] {
    return [...this.state.profiles].sort((a, b) => a.title.localeCompare(b.title))
  }

  find(id: string): ProfileView | undefined {
    return this.state.profiles.find((p) => p.id === id)
  }

  private taken(p: ProfileDef): boolean {
    return this.state.profiles.some((x) => x.id !== p.id && x.title.toLowerCase() === p.title.toLowerCase())
  }

  async save(input: unknown): Promise<ProfileView> {
    const clean = readProfile({ ...(input as object), updatedAt: new Date().toISOString() })
    const old = this.find(clean.id)
    const profile: ProfileView = { ...clean, id: old?.id ?? randomUUID() }
    if (this.taken(profile)) throw new Error(`You already have a profile called "${profile.title}".`)
    if (!old && this.state.profiles.length >= PROFILE_LIMITS.profiles) throw new Error(`You can have at most ${PROFILE_LIMITS.profiles} profiles.`)
    if (old?.backupTeam && old.backupTeam !== profile.backupTeam) this.state.removals.push({ id: old.id, teamId: old.backupTeam })
    this.state.removals = this.state.removals.filter((r) => !(r.id === profile.id && r.teamId === profile.backupTeam))
    this.state.profiles = [...this.state.profiles.filter((x) => x.id !== profile.id), profile]
    this.persist()
    await this.sync([profile.id])
    return this.find(profile.id)!
  }

  async remove(id: string): Promise<void> {
    const p = this.find(id)
    if (!p) return
    this.state.profiles = this.state.profiles.filter((x) => x.id !== id)
    if (p.backupTeam) this.state.removals.push({ id, teamId: p.backupTeam })
    this.persist()
    await this.sync([])
  }

  /** Brings server copies up to date: these profiles (default: those that failed before), and pending removals. */
  async sync(ids = this.state.profiles.filter((p) => p.backupError).map((p) => p.id)): Promise<void> {
    for (const id of ids) {
      const p = this.find(id)
      if (!p?.backupTeam) {
        if (p) delete p.backupError
        continue
      }
      try {
        const server = this.server(p.backupTeam)
        if (!server) throw new Error('That team has no server that can keep a private copy.')
        const { backupError: _, ...def } = p
        await server.saveProfile(def)
        delete p.backupError
      } catch (e) {
        p.backupError = /\b404\b/.test((e as Error).message) ? 'The team server is older than profiles. Run its setup again to update it.' : (e as Error).message
      }
    }
    for (const r of [...this.state.removals]) {
      try {
        const server = this.server(r.teamId)
        if (server) await server.removeProfile(r.id)
        this.state.removals = this.state.removals.filter((x) => x !== r)
      } catch {
        /* tried again next time */
      }
    }
    this.persist()
  }

  /** What a team's server holds that is missing here or differs: cleaned, as anything from a server must be. */
  async serverCopies(teamId: string): Promise<ProfileDef[]> {
    const server = this.server(teamId)
    if (!server) throw new Error('That team has no server that can keep a private copy.')
    const out: ProfileDef[] = []
    for (const raw of await server.listProfiles()) {
      try {
        const p = readProfile({ ...(raw as object), backupTeam: teamId })
        const mine = this.find(p.id)
        if (p.id && (!mine || sha(mine) !== sha(p))) out.push(p)
      } catch {
        /* one bad copy does not hide the others */
      }
    }
    return out
  }

  /**
   * Profiles from a backup file or a server, cleaned again. One with the same id replaces yours only when `replace`;
   * one whose name is taken by another profile is left out.
   */
  restore(input: unknown[], replace: boolean): number {
    let n = 0
    for (const raw of input) {
      let p: ProfileDef
      try {
        p = readProfile(raw)
      } catch {
        continue
      }
      const mine = this.find(p.id)
      const profile = { ...p, id: p.id || randomUUID() }
      if ((mine && !replace) || this.taken(profile) || (!mine && this.state.profiles.length >= PROFILE_LIMITS.profiles)) continue
      this.state.profiles = [...this.state.profiles.filter((x) => x.id !== profile.id), profile]
      n++
    }
    if (n) this.persist()
    return n
  }

  /**
   * Writes what a session needs from a profile, afresh on every start, and returns how to launch with it.
   * `notes`: further lines for the agent (the agents of yours that were put into the session).
   */
  launch(sessionId: string, p: ProfileDef, notes: string[] = []): ProfileLaunch {
    const root = join(this.runsDir, sessionId)
    rmSync(root, { recursive: true, force: true })
    mkdirSync(root, { recursive: true, mode: 0o700 })
    const write = (rel: string, text: string, mode = 0o600) => {
      const file = resolve(root, rel)
      if (!file.startsWith(resolve(root) + sep)) throw new Error(`Bad file path ${rel}`)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, text, { mode })
      return file
    }
    const flags: string[] = []
    const lines = [...notes]
    // --mcp-config takes any number of values, so it is never the last flag.
    if (p.mcp) flags.push(`--mcp-config ${quoteArg(write('mcp.json', p.mcp))}`)
    if (p.strictMcp) flags.push('--strict-mcp-config')
    const settings = profileSettings(p)
    if (settings) flags.push(`--settings ${quoteArg(write('settings.json', settings))}`)
    if (p.skills.length) {
      // Claude Code loads the folder as a plugin for this session and names each skill <folder>:<skill>.
      for (const s of p.skills) for (const f of s.files) write(join('profile', 'skills', s.name, f.path), f.content)
      flags.push(`--plugin-dir ${quoteArg(join(root, 'profile'))}`)
    }
    let bin: string | undefined
    const savers = SAVERS.filter((s) => p.savers.includes(s.id))
    if (savers.length) {
      for (const c of savers.flatMap((s) => s.scripts)) {
        chmodSync(write(join('bin', c.name), c.content, 0o700), 0o700)
        lines.push(`Command \`${c.name}\`: ${c.use}.`)
      }
      bin = join(root, 'bin')
    }
    const text = [p.instructions && `# Profile: ${p.title}\n\n${p.instructions}`, lines.join('\n')].filter(Boolean).join('\n\n')
    if (text) flags.push(`--append-system-prompt-file ${quoteArg(write('instructions.md', `${text}\n`))}`)
    return { flags: flags.join(' '), ...(bin && { bin }), env: { ...p.env } }
  }

  /** Removes what was written for a session. */
  forget(sessionId: string): void {
    rmSync(join(this.runsDir, sessionId), { recursive: true, force: true })
  }
}
