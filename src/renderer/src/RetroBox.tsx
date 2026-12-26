import { useEffect, useState } from 'react'
import type { RetroPlan, RetroState } from '../../shared/types'

const short = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** Settings → Knowledge → Build from past work: see the size of it, run it, then keep the notes worth keeping. */
export function RetroBox() {
  const [plan, setPlan] = useState<RetroPlan | null>(null)
  const [state, setState] = useState<RetroState | null>(null)
  const [dropped, setDropped] = useState<Set<string>>(new Set())
  const [model, setModel] = useState('sonnet')
  const [message, setMessage] = useState('')
  const [looking, setLooking] = useState(false)
  const fail = (e: unknown) => (setLooking(false), setMessage(short(e)))

  // A run goes on when Settings is closed: pick it up again.
  useEffect(() => void window.api.retroState().then((s) => s && (s.running || s.notes.length) && setState(s)), [])
  useEffect(() => {
    if (!state?.running) return
    const t = setInterval(() => void window.api.retroState().then(setState), 2000)
    return () => clearInterval(t)
  }, [state?.running])

  const look = () => {
    setMessage('')
    setLooking(true)
    void window.api.retroPlan().then((p) => (setLooking(false), setPlan(p)), fail)
  }
  const run = () => {
    setPlan(null)
    setDropped(new Set())
    setState({ running: true, done: 0, total: 0, notes: [] })
    void window.api.retroRun(model).then(setState, fail)
  }
  const kept = state?.notes.filter((n) => !dropped.has(n.id)) ?? []
  const save = () =>
    void window.api.retroSave(kept.map((n) => n.id)).then((r) => {
      setState(null)
      setMessage(`${r.saved} ${r.saved === 1 ? 'note' : 'notes'} saved${r.skipped ? `, ${r.skipped} already there` : ''}.`)
    }, fail)
  const toggle = (id: string) =>
    setDropped((d) => {
      const next = new Set(d)
      if (!next.delete(id)) next.add(id)
      return next
    })

  return (
    <div className="setting">
      <span className="setting-text retro">
        <span className="setting-label">Build from past work</span>
        <span className="setting-hint">
          Claude reads the conversations your agents already had on your projects, and your Atomic Chat conversations that belong to one, and drafts notes for people: decisions, gotchas, fixes and how-tos, not agent chatter. You choose which are saved.
        </span>
        {plan && (
          <span className="setting-hint">
            {plan.calls
              ? `${plan.conversations} conversations in ${plan.projects} ${plan.projects === 1 ? 'project' : 'projects'}: ${plan.calls} model ${plan.calls === 1 ? 'call' : 'calls'} on your account. Their text is sent to Claude.${plan.left ? ` ${plan.left} older ones wait for another run.` : ''}`
              : 'No new conversations to read.'}
          </span>
        )}
        {state?.running && <span className="setting-hint" role="status">Reading… {state.done} of {state.total || '?'} done.</span>}
        {state?.error && <span className="setting-hint error-text">{state.error}</span>}
        {state && !state.running && (
          <>
            <span className="setting-hint">{state.notes.length ? `${state.notes.length} drafts. Untick what is not worth keeping.` : 'Nothing worth a note was found.'}</span>
            <span className="retro-list">
              {state.notes.map((n) => (
                <span key={n.id} className="retro-note">
                  <input type="checkbox" aria-label={`Keep ${n.title}`} checked={!dropped.has(n.id)} onChange={() => toggle(n.id)} />
                  <details>
                    <summary>{n.title} <span className="setting-hint">{n.type} · {n.project.split('/').pop()}</span></summary>
                    <pre>{n.body}</pre>
                  </details>
                </span>
              ))}
            </span>
          </>
        )}
        {message && <span className="setting-hint">{message}</span>}
      </span>
      <span className="row">
        {state?.running ? (
          <button onClick={() => void window.api.retroCancel()}>Stop</button>
        ) : state ? (
          <button className="primary" onClick={save}>{kept.length ? `Save ${kept.length}` : state.notes.length ? 'Discard' : 'Done'}</button>
        ) : plan?.calls ? (
          <>
            <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
              {['haiku', 'sonnet', 'opus'].map((m) => <option key={m}>{m}</option>)}
            </select>
            <button className="primary" onClick={run}>Start</button>
          </>
        ) : (
          <button disabled={looking} onClick={look}>{looking ? 'Looking…' : 'Build…'}</button>
        )}
      </span>
    </div>
  )
}
