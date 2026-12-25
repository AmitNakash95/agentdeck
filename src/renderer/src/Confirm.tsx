import { useDialog } from './dialog'
import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * Asks before something that is hard to undo. With `typeToConfirm` the button stays off until that exact text is
 * typed (leaving a team). Rendered into the page body so it sits above any dialog, whatever its glass effect does.
 */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  danger,
  typeToConfirm,
  onConfirm,
  onCancel
}: {
  title: string
  children: ReactNode
  confirmLabel: string
  danger?: boolean
  typeToConfirm?: string
  onConfirm: () => void | Promise<void>
  onCancel: () => void
}) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const ok = !typeToConfirm || typed.trim().toLowerCase() === typeToConfirm.trim().toLowerCase()
  const go = async () => {
    if (!ok || busy) return
    setBusy(true)
    try {
      await onConfirm()
    } finally {
      setBusy(false)
    }
  }
  const dialog = useDialog(onCancel)
  return createPortal(
    <div className="modal-bg confirm-bg" onClick={onCancel}>
      <form
        ref={dialog}
        className="modal confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => (e.preventDefault(), void go())}
      >
        <h2 id="confirm-title">{title}</h2>
        <div className="confirm-body">{children}</div>
        {typeToConfirm && (
          <>
            <label htmlFor="confirm-type">
              Type <strong>{typeToConfirm}</strong> to confirm
            </label>
            <input id="confirm-type" autoFocus autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
          </>
        )}
        <div className="row end">
          <button type="button" onClick={onCancel} autoFocus={!typeToConfirm}>
            Cancel
          </button>
          <button className={danger ? 'danger solid' : 'primary'} disabled={!ok || busy}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </div>,
    document.body
  )
}
