import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateStatus } from '../shared/types'

// A packaged build, with electron-updater replaced by a stub whose events the tests fire.
const u = vi.hoisted(() => {
  const handlers = new Map<string, (arg?: unknown) => void>()
  return {
    version: '0.2.0',
    handlers,
    autoUpdater: {
      autoDownload: undefined as boolean | undefined,
      autoInstallOnAppQuit: undefined as boolean | undefined,
      allowPrerelease: true,
      allowDowngrade: true,
      logger: {} as unknown,
      on: (event: string, fn: (arg?: unknown) => void) => void handlers.set(event, fn),
      checkForUpdates: vi.fn(async () => undefined as unknown),
      downloadUpdate: vi.fn(async () => undefined as unknown),
      quitAndInstall: vi.fn()
    }
  }
})
const shellOpen = vi.hoisted(() => ({ openPath: vi.fn(async () => ''), quit: vi.fn(), swap: vi.fn() }))
vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => u.version, getPath: () => '/x', quit: shellOpen.quit, runningUnderARM64Translation: false }, shell: { openPath: shellOpen.openPath } }))
// Fetching and swapping are tested in self-update.test.ts; here, what the updater does with them.
const own = vi.hoisted(() => ({ bundle: null as string | null, download: vi.fn(async (_v: string, f: { url: string }) => `/dl/${f.url}`) }))
vi.mock('./self-update', async (load) => ({
  ...(await load<typeof import('./self-update')>()),
  replaceableBundle: () => own.bundle,
  downloadFile: own.download,
  unpackMac: async () => '/tmp/new/AgentDeck.app',
  swapAfterQuit: shellOpen.swap
}))
// codesign's report on the app: what a Developer ID signature looks like, or an ad-hoc one.
const sign = vi.hoisted(() => ({ calls: [] as string[][], stderr: 'Authority=Developer ID Application: Acme (ABC123)', fail: false }))
vi.mock('node:child_process', () => ({
  execFile: (cmd: string, args: string[], cb: (e: unknown, r?: { stdout: string; stderr: string }) => void) => {
    sign.calls.push([cmd, ...args])
    if (sign.fail) cb(Object.assign(new Error('codesign failed'), { stderr: sign.stderr }))
    else cb(null, { stdout: '', stderr: sign.stderr })
  }
}))
vi.mock('electron-updater', () => ({ autoUpdater: u.autoUpdater }))
const { Updates, updateMode } = await import('./updates')

const realPlatform = process.platform
const setPlatform = (p: string) => Object.defineProperty(process, 'platform', { value: p, configurable: true })
const fire = (event: string, arg?: unknown) => u.handlers.get(event)!(arg)

async function start(platform: string): Promise<{ updates: InstanceType<typeof Updates>; seen: UpdateStatus[] }> {
  setPlatform(platform)
  const seen: UpdateStatus[] = []
  const updates = new Updates((s) => seen.push(s))
  await updates.check() // waits for init
  return { updates, seen }
}

describe('Updates', () => {
  const appImage = process.env.APPIMAGE
  beforeEach(() => {
    u.handlers.clear()
    u.autoUpdater.checkForUpdates.mockReset().mockResolvedValue(undefined)
    u.autoUpdater.quitAndInstall.mockReset()
    delete process.env.APPIMAGE
  })
  afterEach(() => {
    setPlatform(realPlatform)
    if (appImage === undefined) delete process.env.APPIMAGE
    else process.env.APPIMAGE = appImage
    vi.useRealTimers()
  })

  it('a pre-release build sees pre-releases; a full release does not', async () => {
    u.version = '0.1.0-rc.7'
    await start('win32')
    expect(u.autoUpdater.allowPrerelease).toBe(true)
    u.version = '0.1.0'
    await start('win32')
    expect(u.autoUpdater.allowPrerelease).toBe(false)
    u.version = '0.2.0'
  })

  it('only announces a new version: nothing downloads or installs until you click Update', async () => {
    const { updates, seen } = await start('win32')
    expect(updates.status).toMatchObject({ mode: 'auto', current: '0.2.0', state: 'idle' })
    expect(u.autoUpdater).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: false, allowPrerelease: false, allowDowngrade: false, logger: null })
    expect(u.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1)

    fire('checking-for-update')
    expect(updates.status.state).toBe('checking')
    fire('update-available', { version: '0.3.0' })
    expect(updates.status).toMatchObject({ state: 'available', version: '0.3.0' })
    expect(updates.status.checkedAt).toBeTypeOf('number')
    expect(u.autoUpdater.downloadUpdate).not.toHaveBeenCalled()

    // Your click: it downloads (checked against its sha512), then waits for Restart to update.
    await updates.download()
    expect(u.autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
    fire('download-progress', { percent: 41.6 })
    expect(updates.status).toMatchObject({ state: 'downloading', percent: 42 })
    // Not ready yet: install does nothing.
    await updates.install()
    expect(u.autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    fire('update-downloaded', { version: '0.3.0' })
    expect(updates.status).toMatchObject({ state: 'ready', version: '0.3.0', percent: 100 })
    expect(u.autoUpdater.autoInstallOnAppQuit).toBe(false)
    await updates.install()
    expect(u.autoUpdater.quitAndInstall).toHaveBeenCalledWith(false, true)
    expect(seen.map((s) => s.state)).toEqual(['idle', 'checking', 'available', 'downloading', 'downloading', 'ready'])
  })

  it('downloads and installs by itself only with your permission, and stops when you take it back', async () => {
    const { updates } = await start('win32')
    await updates.setAuto(true)
    expect(u.autoUpdater).toMatchObject({ autoDownload: true, autoInstallOnAppQuit: true })
    fire('update-available', { version: '0.3.0' })
    expect(updates.status.state).toBe('downloading')
    await updates.setAuto(false)
    expect(u.autoUpdater).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: false })
  })

  it('never downloads in a copy that cannot update itself, even when allowed', async () => {
    sign.stderr = 'Signature=adhoc'
    const { updates } = await start('darwin')
    await updates.setAuto(true)
    expect(updates.status.mode).toBe('manual')
    expect(u.autoUpdater.autoDownload).toBe(false)
    fire('update-available', { version: '0.3.0' })
    expect(updates.status.state).toBe('available')
    await updates.download()
    expect(u.autoUpdater.downloadUpdate).not.toHaveBeenCalled()
    sign.stderr = 'Authority=Developer ID Application: Acme (ABC123)'
  })

  it('a feed version that is not newer counts as no update', async () => {
    const { updates } = await start('win32')
    fire('update-available', { version: '0.2.0' })
    expect(updates.status.state).toBe('none')
    fire('update-available', { version: '0.1.9' })
    expect(updates.status.state).toBe('none')
    fire('update-not-available')
    expect(updates.status.state).toBe('none')
  })

  it('by download where the app cannot be replaced (unsigned macOS off a disk image): tells you a version is available', async () => {
    sign.stderr = 'Signature=adhoc'
    const { updates } = await start('darwin')
    expect(updates.status.mode).toBe('manual')
    expect(u.autoUpdater.autoDownload).toBe(false)
    expect(u.autoUpdater.autoInstallOnAppQuit).toBe(false)
    fire('update-available', { version: '1.0.0' })
    expect(updates.status).toMatchObject({ state: 'available', version: '1.0.0' })
  })

  it('says what went wrong in plain words', async () => {
    const { updates } = await start('win32')
    const cases: [string, string][] = [
      ['HttpError: 404 Not Found', 'No published release to update from yet.'],
      ['getaddrinfo ENOTFOUND github.com', 'Offline: will try again later.'],
      ['net::ERR_INTERNET_DISCONNECTED', 'Offline: will try again later.'],
      ['sha512 checksum mismatch, expected abc', 'The download did not match its checksum or signature, so it was not installed.'],
      [`Something odd\nstack trace ${'x'.repeat(300)}`, 'Something odd'],
      [`Long ${'y'.repeat(300)}`, `Long ${'y'.repeat(195)}`]
    ]
    for (const [message, plain] of cases) {
      fire('error', new Error(message))
      expect(updates.status).toMatchObject({ state: 'error', error: plain })
    }
    fire('checking-for-update')
    expect(updates.status.error).toBeUndefined()

    // A check that throws is reported the same way.
    u.autoUpdater.checkForUpdates.mockRejectedValueOnce(new Error('connect ETIMEDOUT'))
    expect(await updates.check()).toMatchObject({ state: 'error', error: 'Offline: will try again later.' })
  })

  it('checks 30 seconds after scheduling, then every 6 hours, until turned off', async () => {
    const { updates } = await start('win32')
    vi.useFakeTimers()
    u.autoUpdater.checkForUpdates.mockClear()
    updates.schedule(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(u.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000)
    expect(u.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2)
    updates.schedule(false)
    await vi.advanceTimersByTimeAsync(12 * 60 * 60 * 1000)
    expect(u.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2)
  })

  it('on macOS installs in place only when signed with a Developer ID', async () => {
    sign.calls.length = 0
    sign.fail = false
    sign.stderr = 'Authority=Developer ID Application: Acme (ABC123)'
    expect(await updateMode('darwin', true, {})).toBe('auto')
    expect(sign.calls[0]).toEqual(['codesign', '-dv', '--verbose=2', '/x'])
    sign.stderr = 'Signature=adhoc'
    expect(await updateMode('darwin', true, {})).toBe('manual')
    // codesign exits non-zero for an unsigned app; its message is still read.
    sign.fail = true
    sign.stderr = 'code object is not signed at all'
    expect(await updateMode('darwin', true, {})).toBe('manual')
    sign.stderr = 'Authority=Developer ID Application: Acme (ABC123)'
    expect(await updateMode('darwin', true, {})).toBe('auto')
    sign.fail = false
  })
})

describe('updating where electron-updater cannot', () => {
  const release = { version: '0.3.0', files: [{ url: 'AgentDeck-linux-amd64.deb', sha512: 'x' }, { url: `AgentDeck-mac-${process.arch}.zip`, sha512: 'x' }] }
  afterEach(() => {
    setPlatform(realPlatform)
    own.bundle = null
  })

  it('downloads a .deb, opens the installer and quits', async () => {
    delete process.env.APPIMAGE
    const { updates } = await start('linux')
    expect(updates.status.mode).toBe('auto')
    fire('update-available', release)
    await updates.download()
    expect(updates.status.state).toBe('ready')
    shellOpen.openPath.mockResolvedValueOnce('no handler')
    await updates.install()
    expect(updates.status.error).toContain('/dl/AgentDeck-linux-amd64.deb')
    fire('update-downloaded', { version: '0.3.0' })
    await updates.install()
    expect(shellOpen.quit).toHaveBeenCalled()
  })

  it('swaps an unsigned Mac app after quitting', async () => {
    sign.stderr = 'Signature=adhoc'
    own.bundle = '/Applications/AgentDeck.app'
    const { updates } = await start('darwin')
    await updates.setAuto(true)
    expect(updates.status.mode).toBe('auto')
    fire('update-available', release)
    await vi.waitFor(() => expect(updates.status.state).toBe('ready'))
    await updates.install()
    expect(shellOpen.swap).toHaveBeenCalledWith('/tmp/new/AgentDeck.app', '/Applications/AgentDeck.app')
  })

  it('says so when the release has no file for this computer', async () => {
    delete process.env.APPIMAGE
    const { updates } = await start('linux')
    fire('update-available', { version: '0.3.0', files: [] })
    await updates.download()
    expect(updates.status).toMatchObject({ state: 'error', error: expect.stringContaining('no file') })
  })
})
