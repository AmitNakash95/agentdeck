// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RecoverySection } from './Recovery'
import { stubApi } from './test/dom'

afterEach(cleanup)

const open = (over: Record<string, unknown> = {}) => {
  const api = stubApi({
    recovery: vi.fn(() => Promise.resolve({ lost: [{ worktree: '/w', title: 'fix login', branch: 'agent/x' }], archived: [{ id: 'a1', repo: '/code/app', title: 'Old work', at: 0, files: 2 }] })),
    recoverSessions: vi.fn(() => Promise.resolve(1)),
    restoreArchived: vi.fn(() => Promise.resolve('recovered/old-work')),
    ...over
  })
  render(<RecoverySection />)
  return api
}

describe('Recovery settings', () => {
  it('brings back lost sessions', async () => {
    const api = open()
    await screen.findByText('1 lost session found')
    await userEvent.click(screen.getByRole('button', { name: 'Bring back' }))
    expect(api.recoverSessions).toHaveBeenCalled()
    expect((await screen.findByRole('status')).textContent).toContain('Brought back 1')
  })

  it('restores archived work and says where it went', async () => {
    const api = open()
    await userEvent.click(await screen.findByRole('button', { name: 'Restore' }))
    expect(api.restoreArchived).toHaveBeenCalledWith('a1')
    expect((await screen.findByRole('status')).textContent).toContain('recovered/old-work')
  })

  it('shows the older archives on request', async () => {
    const archived = Array.from({ length: 13 }, (_, i) => ({ id: `a${i}`, repo: '/r', title: `Work ${i}`, at: 0, files: 1 }))
    open({ recovery: vi.fn(() => Promise.resolve({ lost: [], archived })) })
    await userEvent.click(await screen.findByRole('button', { name: 'Show all 13' }))
    expect(screen.getAllByRole('button', { name: 'Restore' })).toHaveLength(13)
    expect((screen.getByRole('button', { name: 'Bring back' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows why a restore failed, without the plumbing', async () => {
    open({ restoreArchived: vi.fn(() => Promise.reject(new Error("Error invoking remote method 'recovery:restore': Error: Branch recovered/x already exists."))) })
    await userEvent.click(await screen.findByRole('button', { name: 'Restore' }))
    expect((await screen.findByRole('status')).textContent).toBe('Branch recovered/x already exists.')
  })
})
