import { useCallback, useRef } from 'react'

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex]:not([tabindex="-1"])'
/** Open dialogs and popovers, oldest first: only the last one answers Escape. */
const stack: HTMLElement[] = []

/** What had focus lately, so a closing dialog can give it back (React's autoFocus runs before the dialog is seen). */
const focused: HTMLElement[] = []
if (typeof document !== 'undefined')
  document.addEventListener('focusin', (e) => {
    focused.push(e.target as HTMLElement)
    if (focused.length > 20) focused.shift()
  })

/**
 * What every dialog and popover does for the keyboard: focus moves into it (so typing does not go on to the terminal
 * behind), Tab stays inside, Escape closes the top one, and focus goes back where it was. Put the returned ref on the
 * dialog's own element. Without `onClose`, Escape is left alone.
 */
export function useDialog<T extends HTMLElement = HTMLElement>(onClose?: () => void): (el: T | null) => void {
  const close = useRef(onClose)
  close.current = onClose
  const node = useRef<T | null>(null)
  const cleanup = useRef<() => void>(() => {})
  const attach = useCallback((el: T | null) => {
    if (el === node.current) return
    cleanup.current()
    cleanup.current = () => {}
    node.current = el
    if (!el) return
    const before = [...focused].reverse().find((f) => f.isConnected && !el.contains(f))
    stack.push(el)
    // After React's own autoFocus: only move focus when it is still outside.
    queueMicrotask(() => {
      if (node.current !== el || el.contains(document.activeElement)) return
      el.tabIndex = -1
      el.focus()
    })
    const keys = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== el) return
      if (e.key === 'Escape' && !e.defaultPrevented && close.current) return (e.preventDefault(), close.current())
      if (e.key !== 'Tab') return
      const all = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (!all.length) return e.preventDefault()
      const at = all.indexOf(document.activeElement as HTMLElement)
      const to = e.shiftKey ? (at <= 0 ? all.length - 1 : null) : at === -1 || at === all.length - 1 ? 0 : null
      if (to === null) return
      e.preventDefault()
      all[to].focus()
    }
    window.addEventListener('keydown', keys)
    cleanup.current = () => {
      window.removeEventListener('keydown', keys)
      stack.splice(stack.indexOf(el), 1)
      // Back where it was, unless something else has taken focus on purpose (another dialog, a session just opened).
      if ((el.contains(document.activeElement) || document.activeElement === document.body) && before?.isConnected) before.focus()
    }
  }, [])
  return attach
}
