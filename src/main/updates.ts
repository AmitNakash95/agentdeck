import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { app } from 'electron'
import type { UpdateStatus } from '../shared/types'

const run = promisify(execFile)

/**
 * Updates from AgentDeck's GitHub releases (electron-updater checks the release's latest*.yml and the file's sha512).
 * Pre-release builds (0.1.0-rc.N) also see pre-releases; a full release only sees full releases.
 * A new version is announced, never installed behind your back: it downloads when you click Update, or by itself only
 * if you allowed that in Settings. In place where the platform allows it: Windows, the Linux AppImage, and a macOS
 * build signed with a Developer ID (macOS refuses to update an unsigned app in place). Elsewhere you get the download.
 */

const REPO = 'https://github.com/AmitNakash95/agentdeck/releases'

/** Where to download from. "latest" is only the newest full release: while every release is a pre-release it is a 404, so a pre-release build is sent to the list. */
export const releasesUrl = (version = app.getVersion()): string => (isPrerelease(version) ? REPO : `${REPO}/latest`)

/** How this build can update: in place, by download, or not at all (development). */
export async function updateMode(platform = process.platform, packaged = app.isPackaged, env = process.env): Promise<UpdateStatus['mode']> {
  if (!packaged) return 'off'
  if (platform === 'linux') return env.APPIMAGE ? 'auto' : 'manual' // .deb: your package manager's job
  if (platform === 'darwin') {
    const r = await run('codesign', ['-dv', '--verbose=2', app.getPath('exe')]).then(
      (x) => x.stderr,
      (e: { stderr?: string }) => e.stderr ?? ''
    )
    return /Authority=Developer ID Application/.test(r) ? 'auto' : 'manual'
  }
  return 'auto'
}

const parse = (v: string): { core: number[]; pre: string[] } => {
  const [core, ...rest] = v.replace(/^v/, '').split('+')[0].split('-')
  return { core: core.split('.').map((x) => Number(x) || 0), pre: rest.length ? rest.join('-').split('.') : [] }
}

/** 0.1.0-rc.7 is a pre-release; 0.1.0 is not. */
export const isPrerelease = (v: string): boolean => parse(v).pre.length > 0

/** Is `latest` newer than `current`? Semver order: 0.1.0-rc.7 > 0.1.0-rc.2, and any rc comes before its release (0.1.0). */
export function newer(latest: string, current: string): boolean {
  const [a, b] = [parse(latest), parse(current)]
  for (let i = 0; i < 3; i++) if ((a.core[i] ?? 0) !== (b.core[i] ?? 0)) return (a.core[i] ?? 0) > (b.core[i] ?? 0)
  if (!a.pre.length || !b.pre.length) return !a.pre.length && b.pre.length > 0 // a release beats its pre-releases
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const [x, y] = [a.pre[i], b.pre[i]]
    if (x === undefined || y === undefined) return x !== undefined // the longer one is newer
    if (x === y) continue
    const [nx, ny] = [/^\d+$/.test(x), /^\d+$/.test(y)]
    if (nx && ny) return Number(x) > Number(y)
    if (nx !== ny) return ny // numbers come before words
    return x > y
  }
  return false
}

/** electron-updater is CommonJS: depending on how the main bundle loads it, `autoUpdater` is a named export (tests, dev) or only on `default` (the packaged app). */
export async function loadUpdater(): Promise<typeof import('electron-updater').autoUpdater> {
  const m = (await import('electron-updater')) as typeof import('electron-updater') & { default?: typeof import('electron-updater') }
  const autoUpdater = m.autoUpdater ?? m.default?.autoUpdater
  if (!autoUpdater) throw new Error('electron-updater did not load')
  return autoUpdater
}

export class Updates {
  status: UpdateStatus = { state: 'idle', mode: 'off', current: app.getVersion() }
  private timer?: NodeJS.Timeout
  /** Your permission to download and install by itself (Settings). Off: a new version waits for your click. */
  private auto = false
  private ready = this.init()

  constructor(private onChange: (s: UpdateStatus, prev: UpdateStatus) => void) {}

  private set(patch: Partial<UpdateStatus>): void {
    const prev = this.status
    this.status = { ...this.status, ...patch }
    this.onChange(this.status, prev)
  }

  private async init(): Promise<typeof import('electron-updater').autoUpdater | null> {
    const mode = await updateMode().catch(() => 'manual' as const)
    this.set({ mode })
    if (mode === 'off') return null
    const autoUpdater = await loadUpdater().catch((e: Error) => {
      this.set({ state: 'error', error: friendly(e), checkedAt: Date.now() })
      return null
    })
    if (!autoUpdater) return null
    // Nothing downloads or installs without your permission (setAuto) or your click (download).
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    // A pre-release build follows the pre-releases (then the full release when there is one); a full release never offers one.
    autoUpdater.allowPrerelease = isPrerelease(this.status.current)
    autoUpdater.allowDowngrade = false
    autoUpdater.logger = null
    autoUpdater.on('checking-for-update', () => this.set({ state: 'checking', error: undefined }))
    autoUpdater.on('update-not-available', () => this.set({ state: 'none', checkedAt: Date.now() }))
    autoUpdater.on('update-available', (i) =>
      // Never a downgrade, whatever the feed says.
      newer(i.version, this.status.current)
        ? this.set({ state: mode === 'auto' && this.auto ? 'downloading' : 'available', version: i.version, checkedAt: Date.now() })
        : this.set({ state: 'none', checkedAt: Date.now() })
    )
    autoUpdater.on('download-progress', (p) => this.set({ state: 'downloading', percent: Math.round(p.percent) }))
    autoUpdater.on('update-downloaded', (i) => this.set({ state: 'ready', version: i.version, percent: 100 }))
    autoUpdater.on('error', (e) => this.set({ state: 'error', error: friendly(e), checkedAt: Date.now() }))
    return autoUpdater
  }

  /** Whether you allow downloading and installing by itself. Applies from the next check. */
  async setAuto(allowed: boolean): Promise<void> {
    this.auto = allowed
    const u = await this.ready
    if (!u || this.status.mode !== 'auto') return
    u.autoDownload = allowed
    u.autoInstallOnAppQuit = allowed
  }

  /** Downloads the announced version because you asked (it is checked against its sha512); then Restart to update. */
  async download(): Promise<void> {
    const u = await this.ready
    if (!u || this.status.mode !== 'auto' || this.status.state !== 'available') return
    this.set({ state: 'downloading', percent: 0 })
    await u.downloadUpdate().catch((e: Error) => this.set({ state: 'error', error: friendly(e) }))
  }

  /** Checks now, then every 6 hours while `enabled`. */
  schedule(enabled: boolean): void {
    clearInterval(this.timer)
    this.timer = undefined
    if (!enabled) return
    setTimeout(() => void this.check(), 30_000)
    this.timer = setInterval(() => void this.check(), 6 * 60 * 60 * 1000)
  }

  async check(): Promise<UpdateStatus> {
    const u = await this.ready
    if (!u) return this.status
    await u.checkForUpdates().catch((e: Error) => this.set({ state: 'error', error: friendly(e) }))
    return this.status
  }

  /** Restarts into the downloaded version. */
  async install(): Promise<void> {
    const u = await this.ready
    if (u && this.status.state === 'ready') u.quitAndInstall(false, true)
  }
}

function friendly(e: Error): string {
  const m = e.message ?? String(e)
  if (/404|Not Found|Unable to find latest version/i.test(m)) return 'No published release to update from yet.'
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|net::/i.test(m)) return 'Offline: will try again later.'
  if (/sha512 checksum mismatch|signature/i.test(m)) return 'The download did not match its checksum or signature, so it was not installed.'
  return m.split('\n')[0].slice(0, 200)
}
