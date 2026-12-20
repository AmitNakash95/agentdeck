import { useEffect, useState } from 'react'
import type { Session } from '../../shared/types'
import { Icon } from './Icon'

const since = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

/** The agents this session spawned: the ones working now, and the recent ones that finished. */
export function SubAgents({ session }: { session: Session }) {
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(Date.now())
  const sa = session.subagents
  useEffect(() => {
    if (!sa?.running) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [sa?.running])
  if (!sa?.total) return null
  const running = sa.recent.filter((a) => a.state === 'running')
  const finished = sa.recent.filter((a) => a.state !== 'running').reverse()
  return (
    <div className={`subagents ${sa.running ? 'live' : ''}`}>
      <button className="disclosure sub-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="chev">›</span>
        <Icon name="users" size={13} />
        {sa.running ? `${sa.running} agent${sa.running === 1 ? '' : 's'} working` : 'No agents working'}
        <span className="muted"> · {sa.total} spawned in this conversation</span>
      </button>
      {(open || running.length > 0) && (
        <ul className="sub-list">
          {running.map((a) => (
            <li key={a.id} className="running">
              <span className="dot working" />
              <span className="sub-desc">{a.description}</span>
              <span className="muted">
                {a.kind} · {a.startedAt ? since(now - a.startedAt) : ''}
              </span>
            </li>
          ))}
          {open &&
            finished.map((a) => (
              <li key={a.id} className={a.state}>
                <span className={`dot ${a.state === 'failed' ? 'stopped' : 'done'}`} />
                <span className="sub-desc">{a.description}</span>
                <span className="muted">
                  {a.kind}
                  {a.endedAt && a.startedAt ? ` · ${since(a.endedAt - a.startedAt)}` : ''}
                  {a.state === 'failed' ? ' · failed' : ''}
                </span>
              </li>
            ))}
        </ul>
      )}
    </div>
  )
}
