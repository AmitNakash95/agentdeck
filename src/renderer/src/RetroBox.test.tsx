// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { RetroBox } from './RetroBox'
import { stubApi } from './test/dom'

const note = (id: string, title: string) => ({ id, title, project: 'github.com/acme/app', body: 'Body', type: 'fix', tags: [] })
const idle = { running: false, done: 0, total: 0, notes: [] }

describe('Build from past work', () => {
  it('shows the size before running, and saves only the ticked notes', async () => {
    const api = stubApi({
      retroState: vi.fn(() => Promise.resolve(idle)),
      retroPlan: vi.fn(() => Promise.resolve({ conversations: 3, projects: 1, calls: 2, left: 1 })),
      retroRun: vi.fn(() => Promise.resolve({ ...idle, done: 2, total: 2, notes: [note('a', 'Keep me'), note('b', 'Drop me')] })),
      retroSave: vi.fn(() => Promise.resolve({ saved: 1, skipped: 0 }))
    })
    render(<RetroBox />)
    await userEvent.click(screen.getByRole('button', { name: 'Build…' }))
    expect(await screen.findByText(/3 conversations in 1 project: 2 model calls/)).toBeTruthy()
    await userEvent.selectOptions(screen.getByLabelText('Model'), 'haiku')
    await userEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(api.retroRun).toHaveBeenCalledWith('haiku')
    await userEvent.click(await screen.findByLabelText('Keep Drop me'))
    await userEvent.click(screen.getByRole('button', { name: 'Save 1' }))
    expect(api.retroSave).toHaveBeenCalledWith(['a'])
    expect(await screen.findByText('1 note saved.')).toBeTruthy()
  })

  it('picks up a run already going, stops it, and says when there is nothing new', async () => {
    const api = stubApi({ retroState: vi.fn(() => Promise.resolve({ running: true, done: 1, total: 4, notes: [] })), retroCancel: vi.fn(() => Promise.resolve()) })
    const first = render(<RetroBox />)
    expect((await screen.findByRole('status')).textContent).toBe('Reading… 1 of 4 done.')
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(api.retroCancel).toHaveBeenCalled()
    first.unmount()
    stubApi({ retroState: vi.fn(() => Promise.resolve(idle)), retroPlan: vi.fn(() => Promise.resolve({ conversations: 0, projects: 0, calls: 0, left: 0 })) })
    render(<RetroBox />)
    await userEvent.click(screen.getByRole('button', { name: 'Build…' }))
    expect(await screen.findByText('No new conversations to read.')).toBeTruthy()
  })
})
