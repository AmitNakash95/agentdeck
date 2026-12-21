import { useState } from 'react'
import type { Session } from '../../shared/types'
import { Icon } from './Icon'

/** Lessons that arrived for this session's repo while its agent works: read them, pass them on, or wave them away. */
export function NewLessons({ session, onError }: { session: Session; onError: (m: string) => void }) {
  const [open, setOpen] = useState(false)
  const news = session.news
  if (!news?.length) return null
  const run = (p: Promise<void>) => void p.catch((e: Error) => onError(e.message))
  return (
    <div className="subagents news" role="status">
      <div className="news-row">
        <button className="disclosure sub-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="chev">›</span>
          <Icon name="bulb" size={13} />
          {news.length === 1 ? '1 new lesson' : `${news.length} new lessons`} for this repo
          {session.newsQueued && <span className="muted"> · sends when the agent finishes its turn</span>}
        </button>
        <span className="row">
          {!session.newsQueued && (
            <button className="primary" onClick={() => run(window.api.sendNews(session.id))}>
              Send to agent
            </button>
          )}
          <button onClick={() => run(window.api.dismissNews(session.id))}>Dismiss</button>
        </span>
      </div>
      {open && (
        <ul className="sub-list">
          {news.map((n) => (
            <li key={n.id}>
              <span className="sub-desc">{n.text}</span>
              <span className="muted">{n.author}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
