// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../shared/types'
import { stubApi } from './test/dom'

const apiBase = () => ({
  settings: vi.fn(() => Promise.resolve({ settings: DEFAULT_SETTINGS, login: { supported: true } })),
  updateStatus: vi.fn(() => Promise.resolve({ mode: 'off', state: 'idle', current: '0.1.0' })),
  onUpdate: vi.fn(() => () => {}),
  linearStatus: vi.fn(() => Promise.resolve({ connected: false }))
})

let SettingsDialog: typeof import('./SettingsDialog').SettingsDialog
beforeEach(async () => {
  // The dialog reads window.api.platform when its module loads.
  stubApi(apiBase())
  ;({ SettingsDialog } = await import('./SettingsDialog'))
})

const open = (patch: Partial<Settings> = {}, api: Record<string, unknown> = {}) => {
  const calls = stubApi({ ...apiBase(), ...api })
  const onClose = vi.fn()
  render(<SettingsDialog settings={{ ...DEFAULT_SETTINGS, ...patch }} onClose={onClose} />)
  return { calls, onClose }
}
const tab = (name: string) => screen.getByRole('tab', { name })

describe('Settings dialog', () => {
  it('has six tabs and starts on General', () => {
    open()
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['General', 'Notifications', 'Connections', 'Backup & recovery', 'Appearance', 'Accessibility'])
    expect(tab('General').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('tab-general')
  })

  it('shows each tab on its own and only that one is selected', async () => {
    open()
    const heading: Record<string, RegExp> = {
      General: /Open at login/,
      Notifications: /A session needs you/,
      Appearance: /Theme/,
      Accessibility: /Reduce motion/
    }
    for (const [name, text] of Object.entries(heading)) {
      await userEvent.click(tab(name))
      expect(within(screen.getByRole('tabpanel')).getAllByText(text).length).toBeGreaterThan(0)
      expect(screen.getAllByRole('tab').filter((t) => t.getAttribute('aria-selected') === 'true')).toHaveLength(1)
    }
    await userEvent.click(tab('Connections'))
    expect(screen.getByRole('tabpanel').textContent).toBeTruthy()
    await userEvent.click(tab('Backup & recovery'))
    expect(screen.getByRole('tabpanel').textContent).toMatch(/backup/i)
  })

  it('keeps Appearance and Accessibility apart (accessibility has its own tab)', async () => {
    open()
    await userEvent.click(tab('Appearance'))
    expect(screen.queryByText('Reduce motion')).toBeNull()
    await userEvent.click(tab('Accessibility'))
    expect(screen.queryByText('Theme')).toBeNull()
    expect(screen.getByText('Increase contrast')).toBeTruthy()
  })

  describe('style', () => {
    it('offers Glass and the four quiet solid styles, with the current one selected', async () => {
      open({ look: 'slate' })
      await userEvent.click(tab('Appearance'))
      const radios = within(screen.getByRole('radiogroup', { name: 'Style' })).getAllByRole('radio')
      expect(radios.map((r) => r.textContent)).toEqual(['Glass', 'Graphite', 'Slate', 'Sage', 'Sand'])
      expect(radios.filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.textContent)).toEqual(['Slate'])
    })

    it.each([
      ['Graphite', 'graphite'],
      ['Sage', 'sage'],
      ['Sand', 'sand'],
      ['Glass', 'glass']
    ])('choosing %s saves look=%s', async (label, look) => {
      const { calls } = open({ look: 'slate' })
      await userEvent.click(tab('Appearance'))
      await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Style' })).getByRole('radio', { name: label }))
      expect(calls.setSettings).toHaveBeenCalledWith({ look })
    })

    it('saves the theme and text size choices too', async () => {
      const { calls } = open()
      await userEvent.click(tab('Appearance'))
      await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Theme' })).getByRole('radio', { name: 'Dark' }))
      await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Text size' })).getByRole('radio', { name: 'Larger' }))
      expect(calls.setSettings).toHaveBeenCalledWith({ theme: 'dark' })
      expect(calls.setSettings).toHaveBeenCalledWith({ textSize: 'larger' })
    })
  })

  it('accessibility switches map to their settings, on and off', async () => {
    const { calls } = open({ reduceMotion: 'on', contrast: 'system', focusRings: false })
    await userEvent.click(tab('Accessibility'))
    const sw = (name: RegExp) => screen.getByRole('switch', { name }) as HTMLInputElement
    expect(sw(/Reduce motion/).checked).toBe(true)
    expect(sw(/Increase contrast/).checked).toBe(false)
    await userEvent.click(sw(/Reduce motion/))
    await userEvent.click(sw(/Increase contrast/))
    await userEvent.click(sw(/focus rings/))
    expect(calls.setSettings).toHaveBeenCalledWith({ reduceMotion: 'system' })
    expect(calls.setSettings).toHaveBeenCalledWith({ contrast: 'more' })
    expect(calls.setSettings).toHaveBeenCalledWith({ focusRings: true })
  })

  it('notification switches save one setting each', async () => {
    const { calls } = open()
    await userEvent.click(tab('Notifications'))
    await userEvent.click(screen.getByRole('switch', { name: /A session needs you/ }))
    expect(calls.setSettings).toHaveBeenCalledWith({ notifyWaiting: !DEFAULT_SETTINGS.notifyWaiting })
  })

  it('closes with Done, Escape, or a click outside; a click inside stays open', async () => {
    const { onClose } = open()
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    await userEvent.click(document.querySelector('.modal-bg')!)
    expect(onClose).toHaveBeenCalledTimes(3)
    await userEvent.click(screen.getByRole('dialog'))
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('a development build says updates are off and cannot be checked', async () => {
    open()
    expect(await screen.findByText(/Development build: updates are off/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Check now' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('copies diagnostics for a bug report and says so', async () => {
    const { calls } = open({}, { diagnostics: vi.fn(() => Promise.resolve('AgentDeck 0.1.0\nTeams: none')) })
    await userEvent.click(await screen.findByRole('button', { name: 'Copy diagnostics' }))
    expect(calls.copy).toHaveBeenCalledWith('AgentDeck 0.1.0\nTeams: none')
    expect(await screen.findByText(/Copied\. Paste it into your issue/)).toBeTruthy()
  })

  it('says why open-at-login is unavailable', async () => {
    open({}, { settings: vi.fn(() => Promise.resolve({ settings: DEFAULT_SETTINGS, login: { supported: false, reason: 'Not supported in an AppImage' } })) })
    expect(await screen.findByText('Not supported in an AppImage')).toBeTruthy()
    expect((screen.getByRole('switch', { name: /Open at login/ }) as HTMLInputElement).disabled).toBe(true)
  })

  it('every switch saves its own setting', async () => {
    const { calls } = open({}, { updateStatus: vi.fn(() => Promise.resolve({ mode: 'auto', state: 'idle', current: '0.1.0' })) })
    const flip = async (name: RegExp, patch: Partial<Settings>) => {
      await userEvent.click(screen.getByRole('switch', { name }))
      expect(calls.setSettings).toHaveBeenCalledWith(patch)
    }
    await screen.findByText(/AgentDeck 0.1.0/)
    await flip(/Open at login/, { openAtLogin: !DEFAULT_SETTINGS.openAtLogin })
    await flip(/Show in the menu bar/, { tray: !DEFAULT_SETTINGS.tray })
    await flip(/Check for updates/, { checkUpdates: !DEFAULT_SETTINGS.checkUpdates })
    await flip(/Download and install updates/, { autoUpdate: !DEFAULT_SETTINGS.autoUpdate })
    await userEvent.click(tab('Notifications'))
    await flip(/A session finished/, { notifyDone: !DEFAULT_SETTINGS.notifyDone })
    await flip(/Team activity and invitations/, { notifyTeam: !DEFAULT_SETTINGS.notifyTeam })
    await flip(/New team lessons/, { notifyLessons: !DEFAULT_SETTINGS.notifyLessons })
    await flip(/Tool ideas/, { notifyTools: !DEFAULT_SETTINGS.notifyTools })
  })

  describe('updates', () => {
    const status = (u: object) => ({ updateStatus: vi.fn(() => Promise.resolve({ current: '0.1.0', ...u })) })
    it.each([
      [{ mode: 'auto', state: 'checking' }, /Checking/],
      [{ mode: 'auto', state: 'downloading', version: '0.2.0', percent: 40 }, /Downloading 0.2.0 \(40%\)/],
      [{ mode: 'auto', state: 'none' }, /latest version/],
      [{ mode: 'auto', state: 'error', error: 'offline' }, /offline/],
      [{ mode: 'manual', state: 'idle' }, /nothing is installed until you say so/],
      [{ mode: 'auto', state: 'idle' }, /download by themselves/]
    ])('says where it stands: %j', async (u, text) => {
      open({ autoUpdate: true }, status(u))
      expect(await screen.findByText(text)).toBeTruthy()
    })

    it('offers the one button that fits: restart, update or check', async () => {
      const ready = open({}, { ...status({ mode: 'auto', state: 'ready', version: '0.2.0' }), installUpdate: vi.fn(() => Promise.resolve()) })
      await userEvent.click(await screen.findByRole('button', { name: 'Restart to update' }))
      expect(ready.calls.installUpdate).toHaveBeenCalled()
    })

    it('an available update on a copy that cannot update itself says to download it', async () => {
      open({}, status({ mode: 'manual', state: 'available', version: '0.2.0' }))
      expect(await screen.findByRole('button', { name: 'Download' })).toBeTruthy()
      expect(screen.getByText(/0.2.0 is out/)).toBeTruthy()
    })

    it('checks now when asked', async () => {
      const checkForUpdates = vi.fn(() => Promise.resolve({ current: '0.1.0', mode: 'auto', state: 'none' }))
      open({}, { ...status({ mode: 'auto', state: 'idle' }), checkForUpdates })
      await userEvent.click(await screen.findByRole('button', { name: 'Check now' }))
      expect(checkForUpdates).toHaveBeenCalled()
      expect(await screen.findByText(/latest version/)).toBeTruthy()
    })
  })
})

describe('Remote control setting', () => {
  it('saves the default for new sessions', async () => {
    const { calls } = open({}, { setSettings: vi.fn(() => Promise.resolve(DEFAULT_SETTINGS)) })
    await userEvent.click(screen.getByRole('switch', { name: /Remote control for every new session/ }))
    expect(calls.setSettings).toHaveBeenCalledWith({ remoteControlDefault: true })
  })
})
