// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Session } from '../../shared/types'
import { Chat } from './Chat'
import { stubApi } from './test/dom'

const session = (more: Partial<Session> = {}) => ({ id: 'a', status: 'running', ...more }) as Session
const show = (s: Session, items: unknown = []) => {
  const api = stubApi({ chat: vi.fn(async () => items), write: vi.fn() })
  const onTerminal = vi.fn()
  render(<Chat session={s} onTerminal={onTerminal} onResume={() => {}} />)
  return { api, onTerminal }
}

describe('the chat view', () => {
  it('shows the conversation, with transcript text never read as HTML', async () => {
    show(session(), [{ kind: 'user', text: '<img src=x>' }, { kind: 'agent', text: '**done**' }, { kind: 'tool', text: 'Ran ls', failed: true }])
    expect(await screen.findByText('<img src=x>')).toBeTruthy()
    expect(screen.getByRole('log').querySelector('img')).toBeNull()
    expect(screen.getByText('done').tagName).toBe('STRONG')
    expect(screen.getByText(/Ran ls · failed/)).toBeTruthy()
  })

  it('types your message into the session as one paste, then presses Enter', async () => {
    const { api } = show(session({ id: 'send' }))
    await userEvent.type(screen.getByRole('textbox'), 'one{Shift>}{Enter}{/Shift}two\x1b{Enter}')
    expect(api.write).toHaveBeenCalledWith('send', '\x1b[200~one\ntwo\x1b[201~')
    await vi.waitFor(() => expect(api.write).toHaveBeenCalledWith('send', '\r'))
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('')
  })

  it('sends nothing into a question: it takes you to the terminal', async () => {
    const { api, onTerminal } = show(session({ id: 'ask', status: 'waiting', attention: 'input' }))
    await userEvent.type(screen.getByRole('textbox'), 'yes{Enter}')
    expect(api.write).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Answer in the terminal' }))
    expect(onTerminal).toHaveBeenCalled()
  })

  it('offers Resume for a stopped session', async () => {
    show(session({ status: 'exited' }), null)
    expect(await screen.findByText(/no chat view/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
  })
})
