// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Session } from '../../shared/types'
import { stubApi } from './test/dom'
import { LearningDialog } from './LearningDialog'

const session = { id: 'sess-1', title: 'Fix login' } as Session
const open = (api: Record<string, unknown> = {}) => {
  const addLearning = vi.fn((_id: string, _text: string) => Promise.resolve())
  stubApi({ addLearning, ...api })
  const onClose = vi.fn()
  render(<LearningDialog session={session} onClose={onClose} />)
  return { addLearning: (api.addLearning ?? addLearning) as ReturnType<typeof vi.fn>, onClose, save: () => screen.getByRole('button', { name: /^Sav/ }) as HTMLButtonElement, box: () => screen.getByRole('textbox') }
}

describe('Save learning dialog', () => {
  it('has its own text box (Electron has no window.prompt) and starts focused', () => {
    const { box } = open()
    expect(screen.getByRole('dialog', { name: 'Save a learning' })).toBeTruthy()
    expect(document.activeElement).toBe(box())
  })

  it('cannot save nothing or only spaces', async () => {
    const { save, box, addLearning } = open()
    expect(save().disabled).toBe(true)
    await userEvent.type(box(), '   \n  ')
    expect(save().disabled).toBe(true)
    fireEvent.submit(screen.getByRole('dialog'))
    expect(addLearning).not.toHaveBeenCalled()
  })

  it('saves the trimmed text for this session and closes', async () => {
    const { save, box, addLearning, onClose } = open()
    await userEvent.type(box(), '  Run the migrations first  ')
    await userEvent.click(save())
    expect(addLearning).toHaveBeenCalledWith('sess-1', 'Run the migrations first')
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('saves with Cmd+Enter or Ctrl+Enter, but not with a plain Enter (that adds a line)', async () => {
    const { box, addLearning } = open()
    await userEvent.type(box(), 'line one{Enter}line two')
    expect(addLearning).not.toHaveBeenCalled()
    fireEvent.keyDown(box(), { key: 'Enter', ctrlKey: true })
    expect(addLearning).toHaveBeenCalledWith('sess-1', 'line one\nline two')
  })

  it('does not save twice while it is saving', async () => {
    let release = () => {}
    const { save, box, addLearning } = open({ addLearning: vi.fn(() => new Promise<void>((r) => (release = r))) })
    await userEvent.type(box(), 'x')
    await userEvent.click(save())
    expect(save().disabled).toBe(true)
    expect(save().textContent).toBe('Saving…')
    fireEvent.keyDown(box(), { key: 'Enter', metaKey: true }) // regression: the shortcut used to save a second copy
    fireEvent.submit(screen.getByRole('dialog'))
    release()
    expect(addLearning).toHaveBeenCalledTimes(1)
  })

  it('shows why saving failed, keeps the text and lets the person try again', async () => {
    const { save, box, onClose } = open({ addLearning: vi.fn(() => Promise.reject(new Error('this team accepts only the repositories its admin listed'))) })
    await userEvent.type(box(), 'keep me')
    await userEvent.click(save())
    expect((await screen.findByText(/accepts only the repositories/)).className).toBe('error')
    expect((box() as HTMLTextAreaElement).value).toBe('keep me')
    expect(save().disabled).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('cancels with Cancel, Escape or a click outside, without saving', async () => {
    const { onClose, addLearning, box } = open()
    await userEvent.type(box(), 'draft')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
    await userEvent.clear(box())
    await userEvent.click(document.querySelector('.modal-bg')!)
    expect(onClose).toHaveBeenCalledTimes(3)
    expect(addLearning).not.toHaveBeenCalled()
  })

  it('keeps what was typed when the click lands outside, or a selection ends there', async () => {
    const { onClose, box } = open()
    const outside = () => document.querySelector('.modal-bg')!
    await userEvent.type(box(), 'draft')
    await userEvent.click(outside())
    await userEvent.clear(box())
    fireEvent.mouseDown(box())
    fireEvent.click(outside())
    expect(onClose).not.toHaveBeenCalled()
  })

  it('accepts a very long learning as typed (the server decides the limit)', async () => {
    const { save, box, addLearning } = open()
    await userEvent.click(box())
    await userEvent.paste('a'.repeat(20_000))
    await userEvent.click(save())
    expect((addLearning.mock.calls[0][1] as string).length).toBe(20_000)
  })
})
