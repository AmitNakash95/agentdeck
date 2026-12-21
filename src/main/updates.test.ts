import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getVersion: () => '0.2.0', getPath: () => '/x' } }))
const { newer, isPrerelease, releasesUrl, updateMode, Updates } = await import('./updates')

describe('updates', () => {
  it('compares versions', () => {
    expect(newer('0.3.0', '0.2.9')).toBe(true)
    expect(newer('v1.0.0', '0.9.9')).toBe(true)
    expect(newer('0.2.0', '0.2.0')).toBe(false)
    expect(newer('0.2.0-beta.1', '0.2.0')).toBe(false) // a pre-release is older than its release
    expect(newer('0.10.0', '0.9.0')).toBe(true)
  })
  it('orders pre-releases the way semver does', () => {
    expect(newer('0.1.0-rc.7', '0.1.0-rc.2')).toBe(true)
    expect(newer('0.1.0-rc.2', '0.1.0-rc.7')).toBe(false)
    expect(newer('0.1.0-rc.10', '0.1.0-rc.9')).toBe(true) // numbers, not text
    expect(newer('0.1.0-rc.7', '0.1.0-rc.7')).toBe(false)
    expect(newer('0.1.0', '0.1.0-rc.7')).toBe(true) // the release beats its release candidates
    expect(newer('0.1.0-rc.7', '0.1.0')).toBe(false)
    expect(newer('0.2.0-rc.1', '0.1.0')).toBe(true)
    expect(newer('0.1.0-rc.1', '0.1.0-beta.9')).toBe(true) // words in order: beta < rc
    expect(newer('0.1.0-rc.1.1', '0.1.0-rc.1')).toBe(true) // more parts win
    expect(newer('0.1.0-rc.1', '0.1.0-rc.1.1')).toBe(false)
    expect(newer('0.1.0-rc.1', '0.1.0-rc.beta')).toBe(false) // numbers come before words
    expect(newer('0.1.0-rc.beta', '0.1.0-rc.1')).toBe(true)
    expect(newer('1.0.0+build.5', '1.0.0')).toBe(false) // build metadata does not count
  })
  it('knows pre-releases and where to download them', () => {
    expect(isPrerelease('0.1.0-rc.7')).toBe(true)
    expect(isPrerelease('v0.1.0')).toBe(false)
    // "latest" is a 404 while every release is a pre-release
    expect(releasesUrl('0.1.0-rc.7')).toBe('https://github.com/AmitNakash95/agentdeck/releases')
    expect(releasesUrl('0.1.0')).toBe('https://github.com/AmitNakash95/agentdeck/releases/latest')
    expect(releasesUrl()).toBe('https://github.com/AmitNakash95/agentdeck/releases/latest')
  })
  it('updates in place only where the platform allows it', async () => {
    expect(await updateMode('linux', false, {})).toBe('off')
    expect(await updateMode('linux', true, { APPIMAGE: '/a/AgentDeck.AppImage' })).toBe('auto')
    expect(await updateMode('linux', true, {})).toBe('manual')
    expect(await updateMode('win32', true, {})).toBe('auto')
  })

  it('a development build never checks', async () => {
    const seen: string[] = []
    const updates = new Updates((s) => seen.push(s.mode))
    expect(await updates.check()).toEqual({ state: 'idle', mode: 'off', current: '0.2.0' })
    await updates.install()
    expect(seen).toEqual(['off'])
  })
})
