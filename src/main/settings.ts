import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { readSaved, writeWhole } from './safe-write'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { AGENTS, DEFAULT_SETTINGS, MODEL_NAME, type AgentId, type Settings } from '../shared/types'
import { HOME } from './store'

const FILE = join(HOME, 'settings.json')

/** Reads settings, falling back to defaults for anything missing or invalid (an older or hand-edited file). */
export function loadSettings(file = FILE): Settings {
  const saved = readSaved<unknown>(file, null)
  return saved === null ? { ...DEFAULT_SETTINGS } : sanitize(saved)
}

export function saveSettings(s: Settings, file = FILE): void {
  mkdirSync(dirname(file), { recursive: true })
  writeWhole(file, JSON.stringify(s, null, 2))
}

export function sanitize(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback)
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback)
  const d = DEFAULT_SETTINGS
  return {
    openAtLogin: bool(r.openAtLogin, d.openAtLogin),
    tray: bool(r.tray, d.tray),
    repoSetup: Object.fromEntries(
      Object.entries(typeof r.repoSetup === 'object' && r.repoSetup ? r.repoSetup : {}).filter(([, v]) => typeof v === 'string' && v.trim() && v.length <= 1000)
    ) as Record<string, string>,
    repoCheck: Object.fromEntries(
      Object.entries(typeof r.repoCheck === 'object' && r.repoCheck ? r.repoCheck : {}).filter(([, v]) => typeof v === 'string' && v.trim() && v.length <= 1000)
    ) as Record<string, string>,
    maxParallel: typeof r.maxParallel === 'number' && Number.isInteger(r.maxParallel) && r.maxParallel >= 1 && r.maxParallel <= 20 ? r.maxParallel : d.maxParallel,
    queueTokenBudget: typeof r.queueTokenBudget === 'number' && r.queueTokenBudget >= 0 && r.queueTokenBudget <= 1e10 ? Math.round(r.queueTokenBudget) : d.queueTokenBudget,
    remoteControlDefault: bool(r.remoteControlDefault, d.remoteControlDefault),
    theme: pick(r.theme, ['system', 'light', 'dark'] as const, d.theme),
    look: pick(r.look, ['glass', 'graphite', 'slate', 'sage', 'sand'] as const, d.look),
    textSize: pick(r.textSize, ['small', 'default', 'large', 'larger'] as const, d.textSize),
    reduceMotion: pick(r.reduceMotion, ['system', 'on'] as const, d.reduceMotion),
    contrast: pick(r.contrast, ['system', 'more'] as const, d.contrast),
    focusRings: bool(r.focusRings, d.focusRings),
    notifyWaiting: bool(r.notifyWaiting, d.notifyWaiting),
    notifyDone: bool(r.notifyDone, d.notifyDone),
    notifyTeam: bool(r.notifyTeam, d.notifyTeam),
    notifyLessons: bool(r.notifyLessons, d.notifyLessons),
    notifyTools: bool(r.notifyTools, d.notifyTools),
    shareTokens: bool(r.shareTokens, d.shareTokens),
    atomicShare: bool(r.atomicShare, d.atomicShare),
    backupSchedule: pick(r.backupSchedule, ['off', 'daily', 'weekly'] as const, d.backupSchedule),
    backupDir: typeof r.backupDir === 'string' ? r.backupDir.slice(0, 1024) : d.backupDir,
    backupGit: typeof r.backupGit === 'boolean' ? r.backupGit : d.backupGit,
    checkUpdates: bool(r.checkUpdates, d.checkUpdates),
    autoUpdate: bool(r.autoUpdate, d.autoUpdate),
    favoriteAgent: pick(r.favoriteAgent, ['', ...(Object.keys(AGENTS) as AgentId[])] as const, d.favoriteAgent),
    agentModels: Object.fromEntries(
      Object.entries(typeof r.agentModels === 'object' && r.agentModels ? r.agentModels : {}).filter(
        ([k, v]) => k in AGENTS && typeof v === 'string' && MODEL_NAME.test(v)
      )
    ) as Settings['agentModels'],
    knowledgeDir: typeof r.knowledgeDir === 'string' ? r.knowledgeDir.slice(0, 1024) : d.knowledgeDir,
    knowledgeEmbeddings: bool(r.knowledgeEmbeddings, d.knowledgeEmbeddings),
    knowledgeModel: typeof r.knowledgeModel === 'string' && MODEL_NAME.test(r.knowledgeModel) ? r.knowledgeModel : d.knowledgeModel,
    backupKeep: typeof r.backupKeep === 'number' && Number.isInteger(r.backupKeep) && r.backupKeep >= 1 && r.backupKeep <= 1000 ? r.backupKeep : d.backupKeep
  }
}

export const ZOOM: Record<Settings['textSize'], number> = { small: 0.9, default: 1, large: 1.15, larger: 1.3 }

/**
 * Linux has no system call for "open at login": desktops start whatever has an entry in ~/.config/autostart. The
 * entry runs this exact app (the AppImage if that is how it was started) with --hidden.
 */
export function linuxAutostart(enabled: boolean, exec: string, dir = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart')): string {
  const file = join(dir, 'agentdeck.desktop')
  if (!enabled) {
    rmSync(file, { force: true })
    return file
  }
  mkdirSync(dir, { recursive: true })
  const quoted = /[\s"'\\]/.test(exec) ? `"${exec.replace(/(["\\`$])/g, '\\$1')}"` : exec
  writeFileSync(
    file,
    ['[Desktop Entry]', 'Type=Application', 'Name=AgentDeck', 'Comment=Agent sessions, each on its own branch', `Exec=${quoted} --hidden`, 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n')
  )
  return file
}
