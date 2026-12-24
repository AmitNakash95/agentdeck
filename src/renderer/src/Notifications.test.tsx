// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Notice } from '../../shared/types'
import { Notifications } from './Notifications'
import { stubApi } from './test/dom'

const notice = (id: string, kind: Notice['kind'], read = false): Notice => ({ id, kind, title: `Title ${id}`, body: 'app', command: { type: 'open-session', id }, at: Date.now() - 120_000, read })

afterEach(cleanup)

describe('the notifications bell', () => {
  it('counts the new ones and deals with each from the panel', async () => {
    let push: (n: Notice[]) => void = () => {}
    const api = stubApi({
      notices: vi.fn(() => Promise.resolve([notice('a', 'waiting'), notice('b', 'done', true)])),
      onNotices: vi.fn((cb: (n: Notice[]) => void) => ((push = cb), () => {})),
      noticeRead: vi.fn(() => Promise.resolve()),
      noticeDismiss: vi.fn(() => Promise.resolve())
    })
    const open = vi.fn()
    render(<Notifications onOpen={open} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Notifications, 1 new' }))
    expect(screen.getByText(/app · 2m/, { selector: 'li.new span' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Mark all read' }))
    await user.click(screen.getByRole('button', { name: 'Dismiss Title b' }))
    await user.click(screen.getByRole('button', { name: 'Clear all' }))
    expect(api.noticeDismiss).toHaveBeenCalledWith('b')
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(api.noticeRead).toHaveBeenCalledWith('a')
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => push([]))
    await user.click(screen.getByRole('button', { name: 'Notifications' }))
    expect(screen.getByText('Nothing needs you right now.')).toBeTruthy()
  })
})
