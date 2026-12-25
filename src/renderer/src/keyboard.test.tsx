// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { arrowKeys } from './arrows'
import { useDialog } from './dialog'

afterEach(cleanup)
beforeAll(() => window.addEventListener('keydown', arrowKeys))

function Dialog({ name, onClose, children }: { name: string; onClose: () => void; children?: React.ReactNode }) {
  const ref = useDialog(onClose)
  return (
    <div ref={ref} role="dialog" aria-label={name}>
      <button>{name} first</button>
      <button>{name} last</button>
      {children}
    </div>
  )
}

function Screen() {
  const [open, setOpen] = useState(false)
  const [inner, setInner] = useState(false)
  return (
    <>
      <textarea aria-label="terminal" />
      <button onClick={() => setOpen(true)}>Open</button>
      {open && (
        <Dialog name="outer" onClose={() => setOpen(false)}>
          <button onClick={() => setInner(true)}>More</button>
          {inner && <Dialog name="inner" onClose={() => setInner(false)} />}
        </Dialog>
      )}
    </>
  )
}

describe('a dialog and the keyboard', () => {
  it('takes focus from the terminal, keeps Tab inside, closes top first with Escape and gives focus back', async () => {
    const user = userEvent.setup()
    render(<Screen />)
    const opener = screen.getByRole('button', { name: 'Open' })
    await user.click(opener)
    const outer = screen.getByRole('dialog', { name: 'outer' })
    expect(document.activeElement).toBe(outer)
    await user.tab({ shift: true })
    expect(document.activeElement?.textContent).toBe('More')
    await user.tab()
    expect(document.activeElement?.textContent).toBe('outer first')

    await user.click(screen.getByRole('button', { name: 'More' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'inner' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'outer' })).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})

describe('arrow keys', () => {
  it('choose across tabs, only move between sessions, and leave a toggle alone', async () => {
    const user = userEvent.setup()
    const picked = vi.fn()
    const opened = vi.fn()
    const toggled = vi.fn()
    render(
      <>
        <div role="tablist">
          {['One', 'Two', 'Three'].map((t) => (
            <button key={t} role="tab" onClick={() => picked(t)}>
              {t}
            </button>
          ))}
        </div>
        <div className="view-switch">
          <button>Sessions</button>
          <button aria-pressed="false" onClick={toggled}>
            Overview
          </button>
        </div>
        <nav className="tree">
          <button className="project-head">shop</button>
          <div className="tree-body open">
            <button className="session" onClick={opened}>
              a
            </button>
          </div>
          <div className="tree-body">
            <button className="session">folded away</button>
          </div>
          <button className="session">b</button>
        </nav>
      </>
    )
    screen.getByRole('tab', { name: 'One' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(picked).toHaveBeenLastCalledWith('Two')
    await user.keyboard('{End}')
    expect(picked).toHaveBeenLastCalledWith('Three')
    await user.keyboard('{ArrowRight}')
    expect(picked).toHaveBeenLastCalledWith('One')

    screen.getByRole('button', { name: 'Sessions' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement?.textContent).toBe('Overview')
    expect(toggled).not.toHaveBeenCalled()

    screen.getByRole('button', { name: 'shop' }).focus()
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(document.activeElement?.textContent).toBe('b')
    await user.keyboard('{Home}{ArrowUp}')
    expect(document.activeElement?.textContent).toBe('shop')
    expect(opened).not.toHaveBeenCalled()
  })
})
