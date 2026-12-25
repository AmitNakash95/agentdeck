import type { MouseEvent } from 'react'

let pressed: EventTarget | null = null

/**
 * A dialog's backdrop: a click on it closes the dialog, but never throws away something typed, and a text selection that
 * started inside the dialog and ended outside is not a click on it.
 */
export const backdrop = (onClose: () => void, typed = false) => ({
  onMouseDown: (e: MouseEvent) => void (pressed = e.target),
  onClick: (e: MouseEvent) => {
    const from = pressed
    pressed = null
    if (!typed && e.target === e.currentTarget && (!from || from === e.currentTarget)) onClose()
  }
})
