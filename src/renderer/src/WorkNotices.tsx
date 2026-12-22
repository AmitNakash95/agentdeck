import { useEffect, useRef, useState } from 'react'
import type { Session } from '../../shared/types'
import { Icon } from './Icon'

/** How many things about this session want a look: files shared with other sessions, and a failing check. */
export function warningCount(s: Session): number {
  return (s.overlaps?.length ?? 0) + (s.check?.state === 'failed' || s.check?.state === 'gave-up' ? 1 : 0)
}

/** One icon in the session header; it opens the details. Nothing to report, nothing shown. */
export function WorkNotices({ session }: { session: Session }) {
  const [open, setOpen] = useState(false)
  // It opens toward the side with room: rightward when the button is near the left edge of its pane.
  const [rightward, setRightward] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const { check, overlaps } = session
  const count = warningCount(session)
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => !root.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', away)
    window.addEventListener('keydown', esc)
    return () => (window.removeEventListener('mousedown', away), window.removeEventListener('keydown', esc))
  }, [open])
  if (!check && !overlaps?.length) return null
  const label = count ? `${count} warning${count === 1 ? '' : 's'}` : check?.state === 'running' ? 'Running the check' : 'Check passed'
  return (
    <div className="warnings" ref={root}>
      <button className={`warnings-button ${count ? 'has' : ''}`} aria-expanded={open} aria-label={label} title={label} onClick={() => {
        const el = root.current!
        const pane = el.closest('.session-view')
        setRightward(!!pane && el.getBoundingClientRect().right - pane.getBoundingClientRect().left < 360)
        setOpen(!open)
      }}>
        <Icon name={count ? 'alert' : check?.state === 'running' ? 'restart' : 'check'} size={15} />
        {count > 0 && <span>{count}</span>}
      </button>
      {open && (
        <div className={`warnings-pop ${rightward ? 'rightward' : ''}`} role="dialog" aria-label="Session warnings">
          {check && (
            <section>
              <h3 className={check.state === 'passed' ? 'ok' : check.state === 'running' ? '' : 'bad'}>
                {check.state === 'running' && 'Running the check…'}
                {check.state === 'passed' && 'Check passed'}
                {check.state === 'failed' && 'Check failed'}
                {check.state === 'gave-up' && 'Check still fails'}
              </h3>
              {(check.state === 'failed' || check.state === 'gave-up') && (
                <p>
                  Attempt {check.attempts}. {check.state === 'failed' ? 'The agent was told.' : 'The agent is no longer asked.'} Output: <code>.agentdeck-check.log</code> in the session’s folder.
                </p>
              )}
              {check.state === 'gave-up' && <button onClick={() => void window.api.recheck(session.id)}>Try again</button>}
            </section>
          )}
          {overlaps?.map((o) => (
            <section key={o.sessionId}>
              <h3 className="bad">Same files as “{o.title}”</h3>
              <ul>{o.files.map((f) => <li key={f} className="mono">{f}</li>)}</ul>
              <p>Merging both will likely need care. The agent was told in .agentdeck-session.md.</p>
              <button onClick={() => (setOpen(false), window.api.showInMain({ type: 'open-session', id: o.sessionId }))}>Open that session</button>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
