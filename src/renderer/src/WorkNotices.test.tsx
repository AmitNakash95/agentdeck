// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Session } from '../../shared/types'
import { stubApi } from './test/dom'
import { WorkNotices } from './WorkNotices'

const session = (patch: Partial<Session>) => ({ id: 's', ...patch }) as Session

describe('session warnings', () => {
  it('shows nothing when there is nothing to report', () => {
    const { container } = render(<WorkNotices session={session({})} />)
    expect(container.textContent).toBe('')
  })

  it('counts them on one icon and opens the details', async () => {
    const calls = stubApi({ showInMain: vi.fn(), recheck: vi.fn(() => Promise.resolve()) })
    render(<WorkNotices session={session({ overlaps: [{ sessionId: 'o', title: 'Cart', files: ['a.ts', 'b.ts'] }], check: { state: 'gave-up', attempts: 3 } })} />)
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '2 warnings' }))
    expect(screen.getByRole('dialog').textContent).toContain('b.ts')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(calls.recheck).toHaveBeenCalledWith('s')
    await userEvent.click(screen.getByRole('button', { name: 'Open that session' }))
    expect(calls.showInMain).toHaveBeenCalledWith({ type: 'open-session', id: 'o' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
