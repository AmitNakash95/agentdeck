// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session, Ticket } from '../../shared/types'
import { TicketBrowser } from './TicketBrowser'
import { stubApi } from './test/dom'

const t = (identifier: string, title: string, over: Partial<Ticket> = {}): Ticket => ({
  id: identifier, identifier, title, url: 'https://linear.app/a/issue/x', state: 'To do', stateType: 'unstarted', team: 'Core', project: 'Web', assignee: 'Dana', mine: false,
  createdAt: '2026-01-01', updatedAt: new Date().toISOString(), priority: 2, description: `${title} in detail`, ...over
})
const tickets = [t('ENG-1', 'Fix login', { mine: true }), t('ENG-2', 'Add export', { stateType: 'started', state: 'Doing', updatedAt: '2020-01-01' })]
const issue = t('acme/app#7', 'Crash on start', { url: 'https://github.com/acme/app/issues/7', project: 'acme/app', team: 'acme', labels: ['bug'], description: '' })

const open = (over: Record<string, unknown> = {}, sessions: Session[] = [], sources: ('linear' | 'github')[] = ['linear', 'github']) => {
  const api = stubApi({
    linearList: vi.fn(() => Promise.resolve({ issues: tickets, more: true })),
    linearSearch: vi.fn(() => Promise.resolve([t('OLD-9', 'An older login bug', { state: 'Done', stateType: 'completed' })])),
    githubIssues: vi.fn(() => Promise.resolve({ issues: [issue], more: false })),
    githubSearchIssues: vi.fn(() => Promise.resolve([])),
    ...over
  })
  const onStart = vi.fn()
  const onOpenSession = vi.fn()
  const onClose = vi.fn()
  const onConnect = vi.fn()
  render(<TicketBrowser sources={sources} sessions={sessions} onStart={onStart} onOpenSession={onOpenSession} onClose={onClose} onConnect={onConnect} />)
  return { api, onStart, onOpenSession, onClose, onConnect }
}

describe('ticket browser', () => {
  beforeEach(() => localStorage.clear())

  it('says who already has a ticket', async () => {
    open({ ticketHolders: vi.fn(() => Promise.resolve([{ ticket: 'ENG-1', user: 'Noa' }])) })
    expect(await screen.findByText('Noa is on it')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Noa is already on this ticket')
  })

  it('lets whoever may release a claim do so', async () => {
    const releaseTicket = vi.fn(() => Promise.resolve())
    open({ releaseTicket, ticketHolders: vi.fn(() => Promise.resolve([{ ticket: 'ENG-1', user: 'Noa', releaseIn: 't1' }])) })
    await userEvent.click(await screen.findByRole('button', { name: 'Release claim' }))
    expect(releaseTicket).toHaveBeenCalledWith('t1', 'ENG-1')
  })

  it('says when Linear is not connected and takes you to connect it', async () => {
    const { onConnect } = open({}, [], ['github'])
    await userEvent.click(screen.getByRole('button', { name: 'Connect Linear' }))
    expect(onConnect).toHaveBeenCalled()
  })

  it('reads a ticket and starts on it, by button or keyboard', async () => {
    const { onStart, onClose } = open()
    expect(await screen.findByText('Fix login in detail')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Start session' }))
    expect(onStart).toHaveBeenLastCalledWith(tickets[0])
    await userEvent.type(screen.getByLabelText('Search tickets'), '{ArrowDown}{Enter}')
    expect(onStart).toHaveBeenLastCalledWith(tickets[1])
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })

  it('filters as you type, and also finds tickets that are not loaded', async () => {
    const { api } = open()
    await screen.findByRole('option', { name: /Add export/ })
    await userEvent.type(screen.getByLabelText('Search tickets'), 'login')
    expect(screen.queryByRole('option', { name: /Add export/ })).toBeNull()
    expect(await screen.findByRole('option', { name: /An older login bug/ })).toBeTruthy()
    expect(api.linearSearch).toHaveBeenCalledWith('login')
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.getByRole('option', { name: /Add export/ })).toBeTruthy()
  })

  it('keeps your filters, per source, and switches whose tickets and which source', async () => {
    const { api } = open()
    await screen.findByRole('option', { name: /Fix login/ })
    await userEvent.click(screen.getByRole('button', { name: 'In progress' }))
    await userEvent.selectOptions(screen.getByLabelText('Group by'), 'status')
    expect(screen.queryByRole('option', { name: /Fix login/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Everyone' }))
    expect(api.linearList).toHaveBeenLastCalledWith('all')
    await userEvent.click(screen.getByRole('button', { name: 'GitHub' }))
    expect(await screen.findByRole('option', { name: /Crash on start/ })).toBeTruthy()
    expect(screen.getByLabelText('Repository')).toBeTruthy()
    await userEvent.selectOptions(screen.getByLabelText('Label'), 'bug')
    expect(screen.getByText('No description.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Linear' }))
    expect(screen.getByRole('button', { name: 'In progress' }).getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(api.linearList).toHaveBeenCalledTimes(4)
  })

  it('opens the session a ticket already has instead of starting another', async () => {
    const { onOpenSession, onStart } = open({}, [{ id: 's1', ticket: { identifier: 'ENG-1', title: '', url: '' } } as Session])
    await userEvent.dblClick(await screen.findByRole('option', { name: /Fix login/ }))
    expect(onOpenSession).toHaveBeenCalledWith('s1')
    expect(onStart).not.toHaveBeenCalled()
  })

  it('says why tickets cannot be loaded', async () => {
    open({ linearList: vi.fn(() => Promise.reject(new Error("Error invoking remote method 'linear:list': Error: Linear: down"))) }, [], ['linear'])
    expect((await screen.findByRole('alert')).textContent).toBe('Linear: down')
    expect(screen.queryByRole('button', { name: 'GitHub' })).toBeNull()
  })
})
