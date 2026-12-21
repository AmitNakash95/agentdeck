import { useState } from 'react'
import type { LessonNews, Session } from '../../shared/types'
import { Icon } from './Icon'

/**
 * Lessons that arrived for this session's repo while its agent works: read them, pass them on, or wave them away.
 * One line when closed (with the newest lesson), a short scrolling list when open: it never takes the terminal over.
 */
export function NewLessons({ session, onError }: { session: Session; onError: (m: string) => void }) {
  const [open, setOpen] = useState(false)
  const news = session.news
  if (!news?.length) return null
  const newest = [...news].reverse()
  const run = (p: Promise<void>) => void p.catch((e: Error) => onError(e.message))
  return (
    <section className="news" aria-label="New lessons for this repo">
      <div className="news-bar">
        <button className="news-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="chev">›</span>
          <Icon name="bulb" size={14} />
          <span className="news-title" role="status">
            {news.length === 1 ? '1 new lesson' : `${news.length} new lessons`}
          </span>
          {!open && <span className="news-peek">{newest[0].text}</span>}
        </button>
        {session.newsQueued ? (
          <>
            <span className="news-queued" title="Typed once the agent has finished its turn and nothing is half typed">Sends when the agent is ready</span>
            <button className="news-btn" onClick={() => run(window.api.cancelNews(session.id))}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button className="news-btn" title="Hide these for this session" onClick={() => run(window.api.dismissNews(session.id))}>
              Dismiss
            </button>
            <button className="news-btn primary" onClick={() => run(window.api.sendNews(session.id))}>
              Send to agent
            </button>
          </>
        )}
      </div>
      {open && (
        <ul className={`news-list ${news.length > 4 ? 'more' : ''}`} tabIndex={0}>
          {newest.map((n) => (
            <Lesson key={n.id} lesson={n} />
          ))}
        </ul>
      )}
    </section>
  )
}

/** Two lines of a lesson; click for the rest. */
function Lesson({ lesson }: { lesson: LessonNews }) {
  const [full, setFull] = useState(false)
  return (
    <li>
      <button className={`news-item ${full ? 'full' : ''}`} aria-expanded={full} onClick={() => setFull(!full)}>
        <span className="news-text">{lesson.text}</span>
        <span className="news-author">{lesson.author}</span>
      </button>
    </li>
  )
}
