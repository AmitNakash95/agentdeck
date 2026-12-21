// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import './test/dom'
import { ConfirmDialog } from './Confirm'

const setup = (props: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) => {
  const onConfirm = vi.fn()
  const onCancel = vi.fn()
  render(
    <ConfirmDialog title="Remove Dana?" confirmLabel="Remove" onConfirm={onConfirm} onCancel={onCancel} {...props}>
      <p>Their invite stops working.</p>
    </ConfirmDialog>
  )
  return { onConfirm, onCancel, confirm: () => screen.getByRole('button', { name: props.confirmLabel ?? 'Remove' }) as HTMLButtonElement }
}

describe('ConfirmDialog', () => {
  it('is an accessible alert dialog with the question and the explanation', () => {
    setup()
    const d = screen.getByRole('alertdialog')
    expect(d.getAttribute('aria-modal')).toBe('true')
    expect(screen.getByRole('alertdialog', { name: 'Remove Dana?' })).toBeTruthy()
    expect(screen.getByText('Their invite stops working.')).toBeTruthy()
  })

  it('renders into the page body, above any dialog that opened it', () => {
    const { container } = render(
      <div id="host">
        <ConfirmDialog title="t" confirmLabel="Go" onConfirm={() => {}} onCancel={() => {}}>
          x
        </ConfirmDialog>
      </div>
    )
    expect(container.querySelector('[role=alertdialog]')).toBeNull()
    expect(document.body.querySelector(':scope > .confirm-bg [role=alertdialog]')).not.toBeNull()
  })

  it('confirms with one click when nothing needs typing', async () => {
    const { onConfirm, confirm } = setup()
    expect(confirm().disabled).toBe(false)
    expect(screen.queryByRole('textbox')).toBeNull()
    await userEvent.click(confirm())
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('cancels with the button, Escape, or a click outside; a click inside does not', async () => {
    const { onCancel } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(2)
    await userEvent.click(screen.getByText('Their invite stops working.'))
    expect(onCancel).toHaveBeenCalledTimes(2)
    await userEvent.click(document.querySelector('.confirm-bg')!)
    expect(onCancel).toHaveBeenCalledTimes(3)
  })

  it('does not confirm on other keys', () => {
    const { onConfirm, onCancel } = setup()
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'a' })
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('marks a dangerous action', () => {
    expect(setup({ danger: true }).confirm().className).toContain('danger')
  })

  describe('type to confirm (leaving a team)', () => {
    it('keeps the button off until the name is typed', async () => {
      const { onConfirm, confirm } = setup({ typeToConfirm: 'Acme Corp', confirmLabel: 'Leave team' })
      expect(confirm().disabled).toBe(true)
      const box = screen.getByRole('textbox')
      await userEvent.type(box, 'Acme')
      expect(confirm().disabled).toBe(true)
      await userEvent.type(box, ' Corp')
      expect(confirm().disabled).toBe(false)
      await userEvent.click(confirm())
      expect(onConfirm).toHaveBeenCalledTimes(1)
    })

    it('names what to type, and focuses the field', () => {
      setup({ typeToConfirm: 'Acme Corp' })
      expect(screen.getByText('Acme Corp').tagName).toBe('STRONG')
      expect(document.activeElement).toBe(screen.getByRole('textbox'))
    })

    it('ignores case and surrounding spaces', async () => {
      const { confirm } = setup({ typeToConfirm: ' Acme Corp ' })
      await userEvent.type(screen.getByRole('textbox'), '  acme corp')
      expect(confirm().disabled).toBe(false)
    })

    it('does not accept a near miss, a prefix, a longer text or other characters', async () => {
      const { confirm } = setup({ typeToConfirm: 'Acme' })
      const box = screen.getByRole('textbox')
      for (const t of ['Acm', 'Acmee', 'Acme!', 'Acne', 'Аcme' /* Cyrillic A */, 'A c m e']) {
        await userEvent.clear(box)
        await userEvent.type(box, t)
        expect(confirm().disabled, t).toBe(true)
      }
    })

    it('does not confirm on Enter while the name does not match', async () => {
      const { onConfirm } = setup({ typeToConfirm: 'Acme' })
      await userEvent.type(screen.getByRole('textbox'), 'nope{Enter}')
      expect(onConfirm).not.toHaveBeenCalled()
    })

    it('confirms on Enter once it matches', async () => {
      const { onConfirm } = setup({ typeToConfirm: 'Acme' })
      await userEvent.type(screen.getByRole('textbox'), 'acme{Enter}')
      expect(onConfirm).toHaveBeenCalledTimes(1)
    })

    it('works for a long or non-Latin name', async () => {
      const name = 'צוות הפיתוח ' + 'x'.repeat(200)
      const { confirm } = setup({ typeToConfirm: name })
      await userEvent.click(screen.getByRole('textbox'))
      await userEvent.paste(name)
      expect(confirm().disabled).toBe(false)
    })
  })

  it('does not run the action twice while it is working', async () => {
    let release = () => {}
    const onConfirm = vi.fn(() => new Promise<void>((r) => (release = r)))
    const { confirm } = setup({ onConfirm })
    await userEvent.click(confirm())
    expect(confirm().disabled).toBe(true)
    fireEvent.submit(screen.getByRole('alertdialog'))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    release()
    await waitFor(() => expect(confirm().disabled).toBe(false))
  })

  it('becomes usable again when the action fails', async () => {
    const onConfirm = vi.fn(() => Promise.reject(new Error('offline')))
    const { confirm } = setup({ onConfirm })
    // The caller reports the error; the dialog only has to not get stuck. (Its rejection reaches the form's submit handler.)
    const seen: unknown[] = []
    const on = (e: PromiseRejectionEvent) => (seen.push(e.reason), e.preventDefault())
    window.addEventListener('unhandledrejection', on)
    process.on('unhandledRejection', () => {})
    await userEvent.click(confirm())
    await waitFor(() => expect(confirm().disabled).toBe(false))
    window.removeEventListener('unhandledrejection', on)
  })
})
