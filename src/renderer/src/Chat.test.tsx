// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ChatLive, Session } from '../../shared/types'
import { Chat } from './Chat'
import { stubApi } from './test/dom'

const show = (id: string, chat: unknown = { items: [] }, status = 'waiting') => {
  const api = stubApi({ chat: vi.fn(async () => chat), write: vi.fn(), chatAnswer: vi.fn(), chatStop: vi.fn() })
  render(<Chat session={{ id, status } as Session} onResume={() => {}} />)
  return api
}
const live = (more: Partial<ChatLive>) => ({ items: [], live: { busy: true, text: '', ...more } })

describe('the chat view', () => {
  it('shows the conversation and the reply being written, never reading transcript text as HTML', async () => {
    show('a', { items: [{ kind: 'user', text: '<img src=x>' }, { kind: 'tool', text: 'Ran ls', failed: true }], live: { busy: true, text: '**so far**' } })
    expect(await screen.findByText('<img src=x>')).toBeTruthy()
    expect(screen.getByRole('log').querySelector('img')).toBeNull()
    expect(screen.getByText('so far').tagName).toBe('STRONG')
    expect(screen.getByText(/Ran ls · failed/)).toBeTruthy()
  })

  it('sends your message and then Enter', async () => {
    const api = show('send')
    await userEvent.type(screen.getByRole('textbox'), 'one{Shift>}{Enter}{/Shift}two{Enter}')
    expect(api.write.mock.calls).toEqual([['send', 'one\ntwo'], ['send', '\r']])
  })

  it('asks permission with buttons, and can stop a turn', async () => {
    const api = show('p', live({ ask: { id: '1', title: 'Ran rm x', detail: '{}' } }))
    await userEvent.click(await screen.findByRole('button', { name: 'Allow' }))
    await userEvent.click(screen.getByRole('button', { name: 'Deny' }))
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(api.chatAnswer.mock.calls.map((c) => c[2])).toEqual([true, false])
    expect(api.chatStop).toHaveBeenCalledWith('p')
  })

  it('sends the answers once every question has one', async () => {
    const api = show('q', live({ ask: { id: '2', title: 'Ask', detail: '', questions: [{ question: 'Which?', options: ['A'] }, { question: 'When?', options: ['Now'] }] } }))
    await userEvent.click(await screen.findByRole('button', { name: 'A' }))
    expect(api.chatAnswer).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Now' }))
    expect(api.chatAnswer).toHaveBeenCalledWith('q', '2', true, { 'Which?': 'A', 'When?': 'Now' })
  })

  it('offers Resume for a stopped session', async () => {
    show('s', null, 'exited')
    expect(await screen.findByText(/no chat view/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
  })
})
