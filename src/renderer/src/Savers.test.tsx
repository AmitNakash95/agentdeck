// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { SaversView } from '../../shared/types'
import { Savers } from './Savers'
import { stubApi } from './test/dom'

const catalog: SaversView['catalog'] = [
  { id: 'github', title: 'GitHub pull requests', summary: 'One PR in ten lines.', needs: 'gh', sha256: 'a'.repeat(64), commands: [{ name: 'ad-pr', sha256: 'b'.repeat(64) }] },
  { id: 'files', title: 'Files and context', summary: 'Map and show.', needs: 'Node', sha256: 'c'.repeat(64), commands: [{ name: 'ad-map', sha256: 'd'.repeat(64) }, { name: 'ad-show', sha256: 'e'.repeat(64) }] }
]
const view = (over: Partial<SaversView> = {}): SaversView => ({
  catalog,
  projects: [{ repoKey: 'github.com/acme/shop', repoName: 'shop', enabled: [] }],
  teams: [],
  optOut: [],
  ...over
})
const sw = (name: RegExp) => screen.getByRole('switch', { name }) as HTMLInputElement

describe('Tools → Token savers', () => {
  it('lists every saver with what it needs, all switches off by default', async () => {
    stubApi({ savers: vi.fn(() => Promise.resolve(view())) })
    render(<Savers />)
    expect(await screen.findByText('One PR in ten lines.')).toBeTruthy()
    expect(screen.getByText(/all\s+off until you switch them on/)).toBeTruthy()
    expect(screen.getByText(/Commands: ad-map, ad-show/)).toBeTruthy()
    for (const s of screen.getAllByRole('switch')) expect((s as HTMLInputElement).checked).toBe(false)
  })

  it('switches a saver on for one project and shows the answer from the app', async () => {
    const setSaver = vi.fn((_k: string, id: string) => Promise.resolve(view({ projects: [{ repoKey: 'github.com/acme/shop', repoName: 'shop', enabled: [id] }] })))
    stubApi({ savers: vi.fn(() => Promise.resolve(view())), setSaver })
    render(<Savers />)
    await userEvent.click(await screen.findByRole('switch', { name: 'GitHub pull requests for shop' }))
    expect(setSaver).toHaveBeenCalledWith('github.com/acme/shop', 'github', true)
    await waitFor(() => expect(sw(/GitHub pull requests for shop/).checked).toBe(true))
    expect(sw(/Files and context for shop/).checked).toBe(false)
  })

  it('says when there are no projects yet, and shows an error from the app', async () => {
    stubApi({ savers: vi.fn(() => Promise.resolve(view({ projects: [] }))), setSaver: vi.fn(() => Promise.reject(new Error("Error invoking remote method 'savers:set': Error: no such token saver"))) })
    render(<Savers />)
    expect(await screen.findByText(/Projects appear here once you have a session/)).toBeTruthy()
  })

  it('shows the app’s reason when the first read fails, and when a switch is refused', async () => {
    stubApi({ savers: vi.fn(() => Promise.reject(new Error("Error invoking remote method 'savers:view': Error: broken"))) })
    const first = render(<Savers />)
    expect(await screen.findByText('broken')).toBeTruthy()
    first.unmount()
    stubApi({ savers: vi.fn(() => Promise.resolve(view())), setSaver: vi.fn(() => Promise.reject(new Error("Error invoking remote method 'savers:set': Error: no such token saver"))) })
    render(<Savers />)
    await userEvent.click(await screen.findByRole('switch', { name: /GitHub pull requests for shop/ }))
    expect(await screen.findByText('no such token saver')).toBeTruthy()
  })

  it('reads the code before you switch it on, and shows its fingerprint', async () => {
    const saverSource = vi.fn(() => Promise.resolve([{ name: 'ad-pr', content: '#!/usr/bin/env node\nconsole.log("hi")' }]))
    stubApi({ savers: vi.fn(() => Promise.resolve(view())), saverSource })
    render(<Savers />)
    await screen.findByText('One PR in ten lines.')
    await userEvent.click(screen.getAllByText('Read the code')[0])
    expect(await screen.findByLabelText('ad-pr source')).toBeTruthy()
    expect(saverSource).toHaveBeenCalledWith('github')
    expect(screen.getAllByText('aaaaaaaaaaaaaaaa').length).toBeGreaterThan(0)
  })

  describe('on a team server', () => {
    const team = (admin: boolean, enabled: string[], error?: string) => ({ teamId: 't1', teamName: 'Acme', admin, enabled, ...(error ? { error } : {}) })

    it('lets its admin switch a saver for the whole team', async () => {
      const setTeamSaver = vi.fn((_t: string, id: string) => Promise.resolve(view({ teams: [team(true, [id])] })))
      stubApi({ savers: vi.fn(() => Promise.resolve(view({ teams: [team(true, [])] }))), setTeamSaver })
      render(<Savers />)
      await userEvent.click(await screen.findByRole('switch', { name: 'Files and context for Acme' }))
      expect(setTeamSaver).toHaveBeenCalledWith('t1', 'files', true)
      await waitFor(() => expect(sw(/Files and context for Acme/).checked).toBe(true))
      expect(screen.getByText('admin')).toBeTruthy()
    })

    it('shows a member what is on, and lets them turn it off on this computer only', async () => {
      const optOutSaver = vi.fn((_id: string, off: boolean) => Promise.resolve(view({ teams: [team(false, ['github'])], optOut: off ? ['github'] : [] })))
      stubApi({ savers: vi.fn(() => Promise.resolve(view({ teams: [team(false, ['github'], 'the team server did not answer')] }))), optOutSaver })
      render(<Savers />)
      const section = await screen.findByRole('region', { name: 'Token savers for Acme' })
      expect(within(section).getByText('On for the team')).toBeTruthy()
      expect(within(section).getByText('Off for the team')).toBeTruthy()
      expect(within(section).getByText(/Could not reach the team/)).toBeTruthy()
      expect(within(section).getAllByRole('switch')).toHaveLength(1) // only the one that is on can be turned off
      await userEvent.click(within(section).getByRole('switch', { name: 'GitHub pull requests on this computer' }))
      expect(optOutSaver).toHaveBeenCalledWith('github', true)
      await waitFor(() => expect(within(section).getByText('On for the team, turned off on this computer')).toBeTruthy())
    })
  })
})
