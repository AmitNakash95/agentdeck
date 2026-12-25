import { useDialog } from './dialog'
import { useState } from 'react'
import { Icon } from './Icon'
import { backdrop } from './backdrop'
import type { Session } from '../../shared/types'

/** Save learning: one note for every future session on this repository (Electron has no window.prompt). */
export function LearningDialog({ session, onClose }: { session: Session; onClose: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = () => {
    if (busy) return // the shortcut and the form can fire again before the first save answers
    setBusy(true)
    window.api
      .addLearning(session.id, text.trim())
      .then(onClose)
      .catch((e: Error) => {
        setError(e.message)
        setBusy(false)
      })
  }
  const dialog = useDialog(onClose)
  return (
    <div className="modal-bg" {...backdrop(onClose, !!text.trim())}>
      <form
        ref={dialog}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="learn-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) save()
        }}
      >
        <h2 id="learn-title"><Icon name="bulb" size={16} />Save a learning</h2>
        <label htmlFor="learn-text">What should future sessions on this repository know?</label>
        <textarea
          id="learn-text"
          autoFocus
          rows={5}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && text.trim() && save()}
          placeholder="e.g. Run the migrations before the integration tests, or the orders table is missing."
        />
        <p className="muted">Every new session here reads it, and your team does too if this session is shared.</p>
        {error && <div className="error">{error}</div>}
        <div className="row end">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!text.trim() || busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </div>
  )
}
