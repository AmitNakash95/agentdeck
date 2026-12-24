// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Ticket } from '../../shared/types'
import { TicketBrowser } from './TicketBrowser'
import { stubApi } from './test/dom'

const ticket = (n: number, title: string): Ticket => ({ id: `i${n}`, identifier: `ENG-${n}`, title, description: '', url: '', state: 'Todo', stateType: 'unstarted', priority: 0, team: 'Eng', project: 'Shop', assignee: '', mine: true, createdAt: '', updatedAt: '' })
const app = { path: '/code/app', name: 'app', key: 'github.com/acme/app' }

afterEach(() => (cleanup(), localStorage.clear()))

describe('queueing several tickets', () => {
  it('queues one session per ticked ticket, once each has a project', async () => {
    const api = stubApi({
      linearList: vi.fn(() => Promise.resolve({ issues: [ticket(1, 'First'), ticket(2, 'Second'), ticket(3, 'Third')], more: false })),
      queue: vi.fn(() => Promise.resolve({ tasks: [{ ticket: 'ENG-3', status: 'queued' }] })),
      projects: vi.fn(() => Promise.resolve([app])),
      settings: vi.fn(() => Promise.resolve({ settings: { ...DEFAULT_SETTINGS, maxParallel: 1 } })),
      setSettings: vi.fn(() => Promise.resolve()),
      queueAdd: vi.fn(() => Promise.resolve()),
      models: vi.fn(() => Promise.resolve([]))
    })
    render(<TicketBrowser sources={['linear']} sessions={[]} onStart={vi.fn()} onOpenSession={vi.fn()} onClose={vi.fn()} onConnect={() => {}} />)
    const user = userEvent.setup()
    await user.click(await screen.findByLabelText('Select ENG-1'))
    await user.click(screen.getByLabelText('Select ENG-2'))
    expect((screen.getByLabelText('Select ENG-3') as HTMLInputElement).disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Queue 2 sessions' }))
    expect((screen.getByRole('button', { name: '2 need a project' }) as HTMLButtonElement).disabled).toBe(true)
    await user.selectOptions(await screen.findByLabelText('Project for ENG-1'), '/code/app')
    await user.selectOptions(screen.getByLabelText('Project for ENG-2'), '/code/app')
    await user.click(screen.getByLabelText(/Run in parallel/))
    await user.click(screen.getByRole('button', { name: 'Queue them' }))
    expect(api.setSettings).toHaveBeenCalledWith({ maxParallel: 2 })
    expect(api.queueAdd).toHaveBeenCalledWith([
      { repo: '/code/app', agent: 'claude', title: 'ENG-1 First', prompt: 'ENG-1 First', ticket: 'ENG-1', startTicket: true },
      { repo: '/code/app', agent: 'claude', title: 'ENG-2 Second', prompt: 'ENG-2 Second', ticket: 'ENG-2', startTicket: true }
    ])
    expect(await screen.findByText(/2 queued/)).toBeTruthy()
  })

  it('can give them to one session, in the order you set', async () => {
    const api = stubApi({
      linearList: vi.fn(() => Promise.resolve({ issues: [ticket(1, 'First'), ticket(2, 'Second')], more: false })),
      queue: vi.fn(() => Promise.resolve({ tasks: [] })),
      projects: vi.fn(() => Promise.resolve([app])),
      settings: vi.fn(() => Promise.resolve({ settings: DEFAULT_SETTINGS })),
      setSettings: vi.fn(() => Promise.resolve()),
      queueAdd: vi.fn(() => Promise.resolve()),
      models: vi.fn(() => Promise.resolve([]))
    })
    render(<TicketBrowser sources={['linear']} sessions={[]} onStart={vi.fn()} onOpenSession={vi.fn()} onClose={vi.fn()} onConnect={() => {}} />)
    const user = userEvent.setup()
    await user.click(await screen.findByLabelText('Select ENG-1'))
    await user.click(screen.getByLabelText('Select ENG-2'))
    await user.click(screen.getByRole('button', { name: 'Queue 2 sessions' }))
    await user.selectOptions(await screen.findByLabelText('Project for ENG-1'), '/code/app')
    await user.click(screen.getByLabelText(/One session, one by one/))
    await user.click(screen.getByLabelText('Move ENG-2 up'))
    await user.click(screen.getByRole('button', { name: 'Queue them' }))
    expect(api.setSettings).not.toHaveBeenCalled()
    expect(api.queueAdd).toHaveBeenCalledWith([{ repo: '/code/app', agent: 'claude', title: 'ENG-2 +1: Second', prompt: 'ENG-2 +1: Second', ticket: 'ENG-2', startTicket: true, moreTickets: ['ENG-1'] }])
  })
})
