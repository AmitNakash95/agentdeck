import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getVersion: () => '0.2.0', getPath: () => '/x' } }))
const { newer, updateMode } = await import('./updates')

describe('updates', () => {
  it('compares versions', () => {
    expect(newer('0.3.0', '0.2.9')).toBe(true)
    expect(newer('v1.0.0', '0.9.9')).toBe(true)
    expect(newer('0.2.0', '0.2.0')).toBe(false)
    expect(newer('0.2.0-beta.1', '0.2.0')).toBe(false)
    expect(newer('0.10.0', '0.9.0')).toBe(true)
  })
  it('updates in place only where the platform allows it', async () => {
    expect(await updateMode('linux', false, {})).toBe('off')
    expect(await updateMode('linux', true, { APPIMAGE: '/a/AgentDeck.AppImage' })).toBe('auto')
    expect(await updateMode('linux', true, {})).toBe('manual')
    expect(await updateMode('win32', true, {})).toBe('auto')
  })
})
