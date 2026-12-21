import { afterEach, describe, expect, it, vi } from 'vitest'

// The packaged app loads electron-updater (CommonJS) so that `autoUpdater` is only on `default`: the named export is undefined.
// This broke every update check in 0.1.0-rc.8 and earlier while the unit tests, which mock a named export, passed.
vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '0.1.0-rc.8', getPath: () => '/x' } }))
vi.mock('node:child_process', () => ({
  execFile: (_c: string, _a: string[], cb: (e: unknown, r?: { stdout: string; stderr: string }) => void) => cb(null, { stdout: '', stderr: 'Signature=adhoc' })
}))

const stub = () => ({ autoDownload: true, autoInstallOnAppQuit: true, allowPrerelease: false, allowDowngrade: true, logger: {} as unknown, on: vi.fn(), checkForUpdates: vi.fn(async () => undefined) })

describe('loading electron-updater', () => {
  afterEach(() => {
    vi.doUnmock('electron-updater')
    vi.resetModules()
  })

  it('finds autoUpdater on default when the named export is missing (the packaged app)', async () => {
    const au = stub()
    vi.resetModules()
    vi.doMock('electron-updater', () => ({ autoUpdater: undefined, default: { autoUpdater: au } }))
    const { Updates, loadUpdater } = await import('./updates')
    expect(await loadUpdater()).toBe(au)
    const seen: string[] = []
    const updates = new Updates((s) => seen.push(s.state))
    await updates.check()
    expect(au.checkForUpdates).toHaveBeenCalled()
    expect(au.autoDownload).toBe(false) // configured: the check ran, not a silent failure
    expect(au.allowPrerelease).toBe(true) // rc.8 follows pre-releases
    expect(seen).not.toContain('error')
  })

  it('shows an error instead of failing silently when it does not load at all', async () => {
    vi.resetModules()
    vi.doMock('electron-updater', () => ({ autoUpdater: undefined, default: undefined }))
    const { Updates } = await import('./updates')
    const updates = new Updates(() => undefined)
    const status = await updates.check()
    expect(status.state).toBe('error')
    expect(status.error).toMatch(/load|updater/i)
    await expect(updates.download()).resolves.toBeUndefined()
    await expect(updates.setAuto(true)).resolves.toBeUndefined()
  })
})
