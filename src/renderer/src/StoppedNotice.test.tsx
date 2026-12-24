// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StoppedNotice } from './StoppedNotice'

afterEach(cleanup)

describe('a session that is not running', () => {
  it('says so over the terminal and offers to resume', async () => {
    const resume = vi.fn()
    const { rerender, container } = render(<StoppedNotice session={{ status: 'exited', exitCode: 1 }} onResume={resume} />)
    expect(screen.getByRole('heading').textContent).toBe('Session stopped')
    await userEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(resume).toHaveBeenCalled()
    rerender(<StoppedNotice session={{ status: 'exited', exitCode: 0 }} onResume={resume} />)
    expect(screen.getByRole('heading').textContent).toBe('Agent finished')
    rerender(<StoppedNotice session={{ status: 'running' }} onResume={resume} />)
    expect(container.textContent).toBe('')
  })
})
