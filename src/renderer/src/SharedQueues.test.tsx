// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TeamQueues } from '../../shared/sharedqueue'
import { SharedQueues } from './SharedQueues'

afterEach(cleanup)

const team: TeamQueues = {
  teamId: 't',
  teamName: 'Team',
  me: 'me',
  people: [{ id: 'lee', name: 'Lee' }],
  queues: [
    {
      id: 'q',
      name: 'Plan',
      repo: 'github.com/a/b',
      owner: 'lee',
      members: ['me'],
      tasks: [
        { id: 'a', title: 'Fix login', prompt: 'Fix login', agent: 'claude', assignee: 'me' },
        { id: 'b', title: 'Write docs', prompt: 'Write docs', agent: 'claude', assignee: '' }
      ],
      started: true,
      share: false,
      replies: [],
      hash: 'mine-only',
      claimHash: 'mine-and-free',
      mine: 'none',
      consent: { send: false, receive: false }
    }
  ]
}

describe('approving a shared plan', () => {
  it.each([
    [false, 'mine-only'],
    [true, 'mine-and-free']
  ])('approves exactly what was shown (claiming: %s)', async (claim, hash) => {
    const approve = vi.fn(async () => {})
    Object.assign(window, { api: { sharedQueueApprove: approve } })
    render(<SharedQueues teams={[team]} projects={[{ key: 'github.com/a/b', path: '/repo', name: 'b' } as never]} onProjects={() => {}} onEdit={() => {}} onChanged={() => {}} />)
    fireEvent.click(screen.getByText('Plan'))
    if (claim) fireEvent.click(screen.getByRole('checkbox', { name: /claim free tasks/ }))
    fireEvent.click(screen.getByRole('button', { name: /Approve my 1 task/ }))
    expect(approve).toHaveBeenCalledWith('t', 'q', hash, '/repo', expect.anything())
  })
})
