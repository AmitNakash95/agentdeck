import { randomUUID } from 'node:crypto'
import { closeSync, fchmodSync, fstatSync, mkdirSync, openSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { planImport, readBackup, writeBackup, type Backup, type BackupSkill } from '../shared/lessons'
import type { AgentDef } from '../shared/agents'
import { profileCommands, type ProfileDef } from '../shared/profiles'
import { readProfile } from './profiles'
import type { BackupStatus, ImportPreview, ImportReview, Learning, Settings, TeamTool } from '../shared/types'
import type { Teams } from './team/registry'

const MAX_FILE = 50 * 1024 * 1024
const PREFIX = 'agentdeck-lessons-'
const SNAPSHOT = 'agentdeck-snapshot-'
const DAY = 24 * 60 * 60 * 1000

let toolSource: (() => { accepted: TeamTool[]; dismissed: string[] }) | undefined
/** Where backups get the tools you accepted (the app's ToolFinder). */
export function setToolSource(fn: typeof toolSource): void {
  toolSource = fn
}

let skillSource: (() => Promise<BackupSkill[]>) | undefined
/** Where backups get each team's approved skills (the team servers). */
export function setSkillSource(fn: typeof skillSource): void {
  skillSource = fn
}

let agentSource: (() => AgentDef[]) | undefined
/** Where backups get your own agents (the app's AgentHub). */
let profileSource: (() => ProfileDef[]) | undefined
export function setProfileSource(fn: typeof profileSource): void {
  profileSource = fn
}

export function setAgentSource(fn: typeof agentSource): void {
  agentSource = fn
}

/** Every lesson of every team you are in, and your tools, newest file format. Teams that cannot be reached use their last copy. */
export async function collect(teams: Teams): Promise<Backup> {
  const list = teams.all()
  const all = await Promise.all(
    list.map(async (t) => ({
      id: t.id,
      name: t.name,
      ...(await t.snapshot().then(
        (s) => ({ lessons: s.lessons, complete: s.complete, note: s.reason }),
        (e: Error) => ({ lessons: [], complete: false, note: e.message })
      ))
    }))
  )
  const skills = skillSource ? await skillSource().catch(() => []) : []
  // The decision history of every team, whole: it is append-only, so a backup is a faithful copy.
  const decisions = (await Promise.all(list.map(async (t) => (await t.decisions('all').catch(() => [])).map((d) => ({ ...d, teamId: t.id }))))).flat()
  return { exportedAt: new Date().toISOString(), teams: all, ...(toolSource ? { tools: toolSource() } : {}), ...(skills.length ? { skills } : {}), ...(agentSource?.().length ? { agents: agentSource() } : {}), ...(profileSource?.().length ? { profiles: profileSource() } : {}), ...(decisions.length ? { decisions } : {}) }
}

export const count = (b: Backup) => b.teams.reduce((n, t) => n + t.lessons.length, 0)

export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  // To the second: two backups or snapshots in one minute must not overwrite each other. Names still sort by time.
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** Reads size and content through one open handle, so the file checked is the file read. */
export function readBackupFile(file: string): Backup {
  const fd = openSync(file, 'r')
  try {
    if (fstatSync(fd).size > MAX_FILE) throw new Error('This file is too large to be a lessons backup.')
    return readBackup(readFileSync(fd, 'utf8'))
  } finally {
    closeSync(fd)
  }
}

export function preview(file: string): ImportPreview {
  const b = readBackupFile(file)
  return {
    file,
    exportedAt: b.exportedAt,
    teams: b.teams.map((t) => ({
      id: t.id,
      name: t.name,
      count: t.lessons.length
    })),
    tools: b.tools?.accepted.length ?? 0,
    profiles: (b.profiles ?? []).flatMap((raw) => {
      try {
        const p = readProfile(raw)
        return [{ id: p.id, title: p.title, commands: profileCommands(p) }]
      } catch {
        return []
      }
    }),
    agents: (b.agents ?? []).map((a) => ({ id: a.id, title: a.title, when: a.when, items: a.checklist.length })),
    skills: (b.skills ?? []).map((s, i) => ({ key: i, teamId: s.teamId, teamName: s.teamName, name: s.name, description: s.description, author: s.author, files: s.files }))
  }
}

/** mapping: backup team id → your team id ('' or missing: skip that team). */
export async function review(teams: Teams, file: string, mapping: Record<string, string>): Promise<ImportReview[]> {
  const b = readBackupFile(file)
  const out: ImportReview[] = []
  for (const src of b.teams) {
    const to = mapping[src.id]
    if (!to || !teams.has(to)) continue
    const team = teams.get(to)
    const plan = planImport(await team.allLearnings(), src.lessons)
    out.push({
      from: src.id,
      to,
      toName: team.name,
      added: plan.added.length,
      unchanged: plan.unchanged,
      conflicts: plan.conflicts.map((c) => ({
        id: c.backup.id,
        repo: c.backup.repo,
        current: c.current,
        backup: c.backup
      })),
      canReplace: await team.canReplace()
    })
  }
  return out
}

export async function apply(
  teams: Teams,
  file: string,
  mapping: Record<string, string>,
  choices: Record<string, 'keep' | 'replace' | 'both'>
): Promise<{ added: number; replaced: number; kept: number }> {
  const b = readBackupFile(file)
  const result = { added: 0, replaced: 0, kept: 0 }
  for (const src of b.teams) {
    const to = mapping[src.id]
    if (!to || !teams.has(to)) continue
    const team = teams.get(to)
    const plan = planImport(await team.allLearnings(), src.lessons)
    const replaceOk = await team.canReplace()
    const fresh: Learning[] = [...plan.added]
    const replace: Learning[] = []
    for (const c of plan.conflicts) {
      const choice = choices[c.backup.id] ?? 'keep'
      if (choice === 'replace' && replaceOk) replace.push(c.backup)
      else if (choice === 'both') fresh.push({ ...c.backup, id: randomUUID() })
      else result.kept++
    }
    await team.restore(fresh, false)
    await team.restore(replace, true)
    // The history of the lessons restored (and of the project) comes back with them; an entry already there is left alone.
    await team.restoreDecisions((b.decisions ?? []).filter((d) => d.teamId === src.id))
    result.added += fresh.length
    result.replaced += replace.length
  }
  return result
}

/**
 * Scheduled backups: a dated file in the folder, the newest `keep` kept. Called often (startup, every hour); writes
 * only when the last backup is older than the schedule.
 */
export class BackupScheduler {
  private status: BackupStatus
  private running = false

  constructor(
    private teams: Teams,
    private stateFile: string,
    private defaultDir: string
  ) {
    let saved: Partial<BackupStatus> = {}
    try {
      saved = JSON.parse(readFileSync(stateFile, 'utf8')) as Partial<BackupStatus>
    } catch {
      /* first run */
    }
    this.status = {
      dir: defaultDir,
      lastAt: saved.lastAt ?? null,
      lastFile: saved.lastFile ?? null,
      lastError: saved.lastError ?? null,
      // Kept across restarts, so a failed or partial backup still waits before it is tried again.
      lastAttemptAt: saved.lastAttemptAt ?? null,
      incomplete: Array.isArray(saved.incomplete) ? saved.incomplete : []
    }
  }

  current(settings: Settings): BackupStatus {
    return { ...this.status, dir: settings.backupDir || this.defaultDir }
  }

  /** Status with whether the folder is versioned with git now. */
  async describe(settings: Settings): Promise<BackupStatus> {
    const dir = settings.backupDir || this.defaultDir
    const { isGitRepo } = await import('./gitbackup')
    return { ...this.current(settings), git: settings.backupGit && (await isGitRepo(dir)) }
  }

  due(settings: Settings, now = Date.now()): boolean {
    if (settings.backupSchedule === 'off') return false
    const every = settings.backupSchedule === 'daily' ? DAY : 7 * DAY
    if (this.status.lastAttemptAt && now - Date.parse(this.status.lastAttemptAt) < 6 * 60 * 60 * 1000 && this.status.lastAt !== this.status.lastAttemptAt) {
      return false // the last try failed or was partial: wait a while before trying again
    }
    return !this.status.lastAt || now - Date.parse(this.status.lastAt) >= every - 5 * 60 * 1000
  }

  async tick(settings: Settings): Promise<void> {
    if (this.due(settings)) await this.run(settings)
  }

  async run(settings: Settings): Promise<BackupStatus> {
    if (this.running) return this.current(settings)
    this.running = true
    const dir = settings.backupDir || this.defaultDir
    try {
      const b = await collect(this.teams)
      const partial = incomplete(b)
      const { gitBackup, isGitRepo } = await import('./gitbackup')
      let file: string
      let gitNote: string | undefined
      if (settings.backupGit && (await isGitRepo(dir))) {
        // Versioned: one file, a commit when it changed; git keeps every earlier version.
        const lessons = count(b)
        const msg = `AgentDeck backup: ${lessons} lesson${lessons === 1 ? '' : 's'}, ${b.tools?.accepted.length ?? 0} tools, ${b.skills?.length ?? 0} skills${partial.length ? ' (partial)' : ''}`
        const r = await gitBackup(dir, writeBackup(b), msg)
        file = r.file
        gitNote = r.note
      } else {
        file = join(dir, `${PREFIX}${stamp()}${partial.length ? '-partial' : ''}.md`)
        writePrivate(file, writeBackup(b))
        prune(dir, settings.backupKeep)
      }
      const now = new Date().toISOString()
      // A partial backup does not count as the scheduled one: it is tried again (at most every 6 hours) until complete.
      this.status = partial.length
        ? { ...this.status, dir, lastAttemptAt: now, lastFile: file, lastError: null, incomplete: partial, gitNote }
        : { dir, lastAt: now, lastAttemptAt: now, lastFile: file, lastError: null, incomplete: [], gitNote }
    } catch (e) {
      this.status = {
        ...this.status,
        dir,
        lastAttemptAt: new Date().toISOString(),
        lastError: e instanceof Error ? e.message : String(e)
      }
    } finally {
      this.running = false
      writeFileSync(this.stateFile, JSON.stringify(this.status, null, 2))
    }
    return this.current(settings)
  }
}

/** Deletes the oldest scheduled backups beyond `keep`. Only files this app named; anything else in the folder stays. */
export function prune(dir: string, keep: number): void {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  const ours = names
    .filter((f) => f.startsWith(PREFIX) && f.endsWith('.md'))
    .sort()
  // The newest complete backup is never deleted, however many partial ones came after it.
  const newestComplete = [...ours].reverse().find((f) => !f.endsWith('-partial.md'))
  for (const f of ours.slice(0, Math.max(0, ours.length - keep))) if (f !== newestComplete) unlinkSync(join(dir, f))
}

/** Teams that could not be listed in full, with the reason. */
export const incomplete = (b: Backup) => b.teams.filter((t) => t.complete === false).map((t) => `${t.name}: ${t.note ?? 'not listed in full'}`)

/** Backups hold the team's knowledge: readable by you only (on Windows the folder's own permissions apply). */
export function writePrivate(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const fd = openSync(file, 'w', 0o600)
  try {
    try {
      fchmodSync(fd, 0o600) // an existing file keeps its old mode otherwise
    } catch {
      /* not supported here */
    }
    writeFileSync(fd, text)
  } finally {
    closeSync(fd)
  }
}

/**
 * Safety copies AgentDeck makes on its own, before something that loses history: an import that overwrites lessons,
 * or leaving a team (its lessons then disappear from this computer). Private, in AgentDeck's home; the newest 50 kept.
 */
export async function snapshot(teams: Teams, dir: string, why: string, onlyTeam?: string): Promise<string> {
  const b = await collect(teams)
  if (onlyTeam) b.teams = b.teams.filter((t) => t.id === onlyTeam)
  const file = join(dir, `${SNAPSHOT}${stamp()}-${why}.md`)
  writePrivate(file, writeBackup(b))
  const ours = readdirSync(dir).filter((f) => f.startsWith(SNAPSHOT)).sort()
  for (const f of ours.slice(0, Math.max(0, ours.length - 50))) unlinkSync(join(dir, f))
  return file
}
