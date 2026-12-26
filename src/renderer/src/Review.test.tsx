// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ReviewItem, ReviewView } from '../../shared/types'
import { REVIEW_CHANGED, ReviewBadge, ReviewDialog, useReviewCount } from './Review'
import { stubApi } from './test/dom'

const item = (id: string, patch: Partial<ReviewItem> = {}): ReviewItem => ({ id, repo: 'github.com/acme/app', text: `Lesson ${id}`, author: 'dana', session: 'Fix login', agent: 'claude', createdAt: '2026-12-20T10:00:00.000Z', teamId: 'personal', teamName: 'Personal', canReview: true, ...patch })
const view = (patch: Partial<ReviewView> = {}): ReviewView => ({
  suggested: [item('a', { status: 'suggested' }), item('b', { status: 'suggested', agent: 'mcp', session: 'migrate via Claude' })],
  approved: [item('c', { author: 'amit' }), item('d')],
  history: [
    { id: 'h1', repo: 'github.com/acme/app', kind: 'suggested', subject: 'd', text: 'Lesson d', actor: 'dana', by: 'agent', agent: 'claude', at: '2026-12-19T10:00:00.000Z', teamId: 'personal', teamName: 'Personal' },
    { id: 'h2', repo: 'github.com/acme/other', kind: 'edited', subject: 'x', text: 'New text', before: 'Old text', actor: 'amit', by: 'person', at: '2026-12-20T10:00:00.000Z', teamId: 'personal', teamName: 'Personal' },
    { id: 'h3', repo: 'github.com/acme/app', kind: 'decision', subject: 'n', text: 'We chose Postgres', actor: 'Claude', by: 'agent', agent: 'claude', at: '2026-12-18T10:00:00.000Z', teamId: 'personal', teamName: 'Personal' }
  ],
  tally: [{ agent: 'Claude Code', suggested: 3, approved: 1, edited: 1, rejected: 1, pending: 1 }],
  ...patch
})
const open = (v: ReviewView | Promise<ReviewView> = view(), api: Record<string, unknown> = {}) => {
  const reviewList = vi.fn(() => Promise.resolve(v))
  const reviewDecide = vi.fn((..._a: unknown[]) => Promise.resolve(view({ suggested: [] })))
  stubApi({ reviewList, reviewDecide, ...api })
  const onClose = vi.fn()
  const onChanged = vi.fn()
  render(<ReviewDialog onClose={onClose} onChanged={onChanged} />)
  return { reviewDecide: (api.reviewDecide ?? reviewDecide) as ReturnType<typeof vi.fn>, onClose, onChanged }
}

describe('Review lessons', () => {
  it('says no session reads a suggestion until a person approves it, and shows who suggested each', async () => {
    open()
    expect(await screen.findByText('Lesson a')).toBeTruthy()
    expect(screen.getByText(/No session reads one before that/)).toBeTruthy()
    expect(screen.getByText(/Claude Code for dana · Fix login · acme\/app · Personal · 2026-12-20/)).toBeTruthy()
    expect(screen.getByText(/Remote agent \(MCP\) for dana · migrate via Claude/)).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Suggested (2)' })).toBeTruthy()
  })

  it('keeps the list free of numbers, and shows what each agent suggested under History', async () => {
    open()
    await screen.findByText('Lesson a')
    expect(screen.queryByRole('table')).toBeNull()
    await userEvent.click(screen.getByRole('tab', { name: 'History' }))
    const table = await screen.findByRole('table', { name: 'What each agent suggested' })
    expect(within(table).getAllByRole('row')[1].textContent).toBe('Claude Code31111')
  })

  it('approves one lesson', async () => {
    const { reviewDecide, onChanged } = open()
    await userEvent.click((await screen.findAllByRole('button', { name: 'Approve' }))[0])
    expect(reviewDecide).toHaveBeenCalledWith('personal', 'github.com/acme/app', 'a', 'approve', undefined)
    await waitFor(() => expect(screen.getByText(/Nothing is waiting/)).toBeTruthy())
    expect(onChanged).toHaveBeenCalled()
  })

  it('rejects one lesson', async () => {
    const { reviewDecide } = open()
    await userEvent.click((await screen.findAllByRole('button', { name: 'Reject' }))[1])
    expect(reviewDecide).toHaveBeenCalledWith('personal', 'github.com/acme/app', 'b', 'reject', undefined)
  })

  it('edits then approves, and cancelling an edit changes nothing', async () => {
    const { reviewDecide } = open()
    await userEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0])
    const box = screen.getByRole('textbox', { name: 'Lesson text' })
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('textbox', { name: 'Lesson text' })).toBeNull()
    await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    const again = screen.getByRole('textbox', { name: 'Lesson text' })
    expect(box).not.toBe(again)
    await userEvent.clear(again)
    expect((screen.getByRole('button', { name: 'Approve with my edit' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.type(again, 'A better lesson')
    await userEvent.click(screen.getByRole('button', { name: 'Approve with my edit' }))
    expect(reviewDecide).toHaveBeenCalledWith('personal', 'github.com/acme/app', 'a', 'approve', 'A better lesson')
  })

  it('approves several at once', async () => {
    const { reviewDecide } = open()
    await screen.findByText('Lesson a')
    expect((screen.getByRole('button', { name: /Approve selected/ }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Select all' }))
    await userEvent.click(screen.getByRole('button', { name: 'Approve selected (2)' }))
    expect(reviewDecide).toHaveBeenCalledTimes(2)
    expect(reviewDecide.mock.calls.map((c) => c[2])).toEqual(['a', 'b'])
  })

  it('selects and unselects one lesson, and all', async () => {
    open()
    await screen.findByText('Lesson a')
    const first = screen.getByRole('checkbox', { name: /Select: Lesson a/ })
    await userEvent.click(first)
    expect(screen.getByRole('button', { name: 'Approve selected (1)' })).toBeTruthy()
    await userEvent.click(first)
    expect(screen.getByRole('button', { name: 'Approve selected (0)' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Select all' }))
    await userEvent.click(screen.getByRole('button', { name: 'Select none' }))
    expect(screen.getByRole('button', { name: 'Approve selected (0)' })).toBeTruthy()
  })

  it('shows a member of a team server the suggestions, but only an admin decides', async () => {
    open(view({ suggested: [item('a', { status: 'suggested', canReview: false, teamName: 'Acme' })], approved: [item('c', { canReview: false })] }))
    expect(await screen.findByText(/Only the admin of Acme approves or rejects lessons/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    await userEvent.click(screen.getByRole('tab', { name: 'Approved' }))
    expect(screen.queryByRole('button', { name: 'Remove…' })).toBeNull()
  })

  it('removes an approved lesson only after asking, and says which came from an agent', async () => {
    const { reviewDecide } = open()
    await userEvent.click(await screen.findByRole('tab', { name: 'Approved' }))
    expect(screen.getByText(/Claude Code suggestion, approved/)).toBeTruthy() // lesson d
    expect(screen.getByText(/^amit · /)).toBeTruthy() // lesson c was saved by a person
    await userEvent.click(screen.getAllByRole('button', { name: 'Remove…' })[0])
    expect(screen.getByText('Remove it from every future session?')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(reviewDecide).not.toHaveBeenCalled()
    await userEvent.click(screen.getAllByRole('button', { name: 'Remove…' })[0])
    await userEvent.click(screen.getByRole('button', { name: 'Remove lesson' }))
    expect(reviewDecide).toHaveBeenCalledWith('personal', 'github.com/acme/app', 'c', 'reject', undefined)
  })

  it('shows the history, with the text before and after an edit, and filters by project', async () => {
    open()
    await userEvent.click(await screen.findByRole('tab', { name: 'History' }))
    expect(screen.getByText(/nothing here can be edited or deleted/)).toBeTruthy()
    expect(screen.getByText(/suggested a lesson/)).toBeTruthy()
    expect(screen.getByText(/recorded a decision/)).toBeTruthy()
    expect(screen.getByText('Old text')).toBeTruthy()
    expect(screen.getByText('New text')).toBeTruthy()
    expect(screen.getByText(/\(Claude Code\)/)).toBeTruthy()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Project' }), 'github.com/acme/other')
    expect(screen.queryByText(/suggested a lesson/)).toBeNull()
    expect(screen.getByText('New text')).toBeTruthy()
  })

  it('says so when nothing has happened yet', async () => {
    open(view({ suggested: [], approved: [], history: [], tally: [] }))
    expect(await screen.findByText(/Nothing is waiting/)).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    await userEvent.click(screen.getByRole('tab', { name: 'Approved' }))
    expect(screen.getByText(/No approved lessons/)).toBeTruthy()
    await userEvent.click(screen.getByRole('tab', { name: 'History' }))
    expect(screen.getByText(/No decisions recorded yet/)).toBeTruthy()
  })

  it('shows why a decision failed, and lets you try again', async () => {
    const reviewDecide = vi.fn().mockRejectedValueOnce(new Error('Only the admin of Acme approves and rejects lessons')).mockResolvedValue(view({ suggested: [] }))
    open(view(), { reviewDecide })
    await userEvent.click((await screen.findAllByRole('button', { name: 'Approve' }))[0])
    expect((await screen.findByRole('alert')).textContent).toMatch(/Only the admin of Acme/)
    await userEvent.click(screen.getAllByRole('button', { name: 'Approve' })[0])
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('shows why the list could not be read', async () => {
    stubApi({ reviewList: () => Promise.reject(new Error('Cannot reach team.example.com')) })
    render(<ReviewDialog onClose={() => undefined} />)
    expect((await screen.findByRole('alert')).textContent).toMatch(/Cannot reach/)
  })

  it('closes with the button, the Escape key, or a click outside', async () => {
    const { onClose } = open()
    await screen.findByText('Lesson a')
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await userEvent.keyboard('{Escape}')
    await userEvent.type(screen.getByRole('dialog'), '{Escape}')
    expect(onClose).toHaveBeenCalled()
    const bg = document.querySelector('.modal-bg') as HTMLElement
    await userEvent.click(bg)
    expect(onClose.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('does nothing twice while a decision is being made', async () => {
    let finish: (v: ReviewView) => void = () => undefined
    const reviewDecide = vi.fn(() => new Promise<ReviewView>((r) => (finish = r)))
    open(view(), { reviewDecide })
    const approve = (await screen.findAllByRole('button', { name: 'Approve' }))[0]
    await userEvent.click(approve)
    await userEvent.click(approve)
    expect(reviewDecide).toHaveBeenCalledTimes(1)
    finish(view({ suggested: [] }))
    await waitFor(() => expect(screen.getByText(/Nothing is waiting/)).toBeTruthy())
  })
})

describe('the Overview badge', () => {
  it('shows how many suggestions wait, says so to a screen reader, and caps at 999+', () => {
    const { rerender } = render(<ReviewBadge count={3} />)
    expect(screen.getByRole('status', { name: '3 suggested lessons waiting for review' }).textContent).toBe('3')
    rerender(<ReviewBadge count={1} />)
    expect(screen.getByRole('status', { name: '1 suggested lesson waiting for review' })).toBeTruthy()
    rerender(<ReviewBadge count={1250} />)
    expect(screen.getByRole('status').textContent).toBe('999+')
  })

  it('shows nothing when nothing waits', () => {
    render(<ReviewBadge count={0} />)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('counts from the app, on a timer and when a decision is made, and survives an error', async () => {
    vi.useFakeTimers()
    try {
      const reviewCount = vi.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(1).mockRejectedValueOnce(new Error('down')).mockResolvedValue(0)
      stubApi({ reviewCount })
      const Probe = () => <span data-testid="n">{useReviewCount()}</span>
      const { unmount } = render(<Probe />)
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(screen.getByTestId('n').textContent).toBe('2')
      window.dispatchEvent(new Event(REVIEW_CHANGED))
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(screen.getByTestId('n').textContent).toBe('1')
      await act(() => vi.advanceTimersByTimeAsync(20_000)) // the timer, and this read fails: the number stays
      expect(screen.getByTestId('n').textContent).toBe('1')
      await act(() => vi.advanceTimersByTimeAsync(20_000))
      expect(screen.getByTestId('n').textContent).toBe('0')
      unmount()
      const calls = reviewCount.mock.calls.length
      await act(() => vi.advanceTimersByTimeAsync(60_000))
      expect(reviewCount.mock.calls.length).toBe(calls)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the scroll hint', () => {
  const size = (el: HTMLElement, scrollHeight: number, clientHeight: number, scrollTop = 0) => {
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight })
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight })
    el.scrollTop = scrollTop
  }

  it('says there is more below, scrolls when pressed, and goes away at the bottom', async () => {
    open()
    const list = (await screen.findByRole('tabpanel')) as HTMLDivElement
    expect(screen.queryByRole('button', { name: /Scroll for more/ })).toBeNull() // jsdom lays nothing out: it all fits
    size(list, 1000, 400)
    list.dispatchEvent(new Event('scroll'))
    const more = await screen.findByRole('button', { name: /Scroll for more/ })
    expect(list.parentElement?.className).toContain('has-more')
    const scrollBy = vi.fn()
    list.scrollBy = scrollBy as unknown as typeof list.scrollBy
    await userEvent.click(more)
    expect(scrollBy).toHaveBeenCalledWith({ top: 320, behavior: 'smooth' })
    size(list, 1000, 400, 600) // the bottom
    list.dispatchEvent(new Event('scroll'))
    await waitFor(() => expect(screen.queryByRole('button', { name: /Scroll for more/ })).toBeNull())
  })

  it('works on every tab and re-checks when the content changes', async () => {
    open()
    await userEvent.click(await screen.findByRole('tab', { name: 'Approved' }))
    const list = screen.getByRole('tabpanel') as HTMLDivElement
    size(list, 900, 300)
    list.dispatchEvent(new Event('scroll'))
    expect(await screen.findByRole('button', { name: /Scroll for more/ })).toBeTruthy()
    await userEvent.click(screen.getByRole('tab', { name: 'History' }))
    expect(screen.queryByRole('button', { name: /Scroll for more/ })).toBeNull() // a fresh list that fits
  })

  it('watches its size where the browser can', async () => {
    const observe = vi.fn()
    const disconnect = vi.fn()
    let fire: () => void = () => undefined
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { fire = cb } observe = observe; disconnect = disconnect })
    try {
      const { onClose } = open()
      const list = (await screen.findByRole('tabpanel')) as HTMLDivElement
      await waitFor(() => expect(observe).toHaveBeenCalled()) // effects can land a tick after the panel shows
      size(list, 800, 300)
      fire()
      expect(await screen.findByRole('button', { name: /Scroll for more/ })).toBeTruthy()
      expect(onClose).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('Lesson details', () => {
  it('shows where a lesson came from, and lets a reviewer say a doubted one is right', async () => {
    const approved = [item('c', { title: 'Exports', checkedOn: '2026-12-01', topics: ['export'], repos: ['github.com/acme/other'], source: 'https://x.test/1', wrong: 2 }), item('d', { wrong: 1, canReview: false })]
    const { reviewDecide } = open(view({ approved }))
    await screen.findByText('Lesson a')
    await userEvent.click(screen.getByRole('tab', { name: /Approved/ }))
    expect(screen.getByText(/Exports · checked 2026-12-01 · also github.com\/acme\/other · only for export/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Where it was learned' }).getAttribute('href')).toBe('https://x.test/1')
    expect(screen.getByText('2 sessions said this is wrong.')).toBeTruthy()
    expect(screen.getByText('A session said this is wrong.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'It is right' }))
    expect(reviewDecide).toHaveBeenCalledWith('personal', 'github.com/acme/app', 'c', 'approve', undefined)
  })
})

describe('Editing lesson details', () => {
  it('saves an approved lesson’s details with its text, lists split at commas', async () => {
    const { reviewDecide } = open(view({ approved: [item('c', { title: 'Old', topics: ['export'] })] }))
    await screen.findByText('Lesson a')
    await userEvent.click(screen.getByRole('tab', { name: /Approved/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await userEvent.clear(screen.getByLabelText('Title'))
    await userEvent.type(screen.getByLabelText('Also applies to'), 'github.com/acme/a, github.com/acme/b')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(reviewDecide).toHaveBeenCalledWith('personal', 'github.com/acme/app', 'c', 'approve', 'Lesson c', {
      title: '', source: '', commit: '', checkedOn: '', repos: ['github.com/acme/a', ' github.com/acme/b'], topics: ['export']
    })
  })

  it('cancels without saving', async () => {
    const { reviewDecide } = open()
    await screen.findByText('Lesson a')
    await userEvent.click(screen.getByRole('tab', { name: /Approved/ }))
    await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText('Title')).toBeNull()
    expect(reviewDecide).not.toHaveBeenCalled()
  })
})
