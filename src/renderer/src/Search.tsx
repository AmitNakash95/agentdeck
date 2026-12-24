import { useEffect, useRef, useState } from 'react'
import { AGENTS, sessionState, ticketsOf, type SearchHit, type Session } from '../../shared/types'
import { Icon } from './Icon'

const MOD = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+'

/** The sidebar's search box: names, branches and tickets at once; what was said, a moment later. */
export function SearchBox({ query, onQuery }: { query: string; onQuery: (q: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((navigator.platform.startsWith('Mac') ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="side-search">
      <Icon name="search" size={13} />
      <input
        ref={input}
        type="search"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && (onQuery(''), e.currentTarget.blur())}
        placeholder="Search sessions"
        aria-label="Search sessions, conversations and terminals"
      />
      {!query && <kbd>{MOD}K</kbd>}
    </div>
  )
}

const WHO = { you: 'You', agent: 'Agent', terminal: 'Terminal' }

export function SearchResults({ query, sessions, activeId, onOpen }: { query: string; sessions: Session[]; activeId: string | null; onOpen: (id: string) => void }) {
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const q = query.trim().toLowerCase()

  useEffect(() => {
    setHits(null)
    if (q.length < 2) return
    let alive = true
    const t = setTimeout(() => void window.api.searchSessions(q).then((h) => alive && setHits(h)), 250)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q])

  const named = sessions.filter((s) =>
    [s.title, s.branch, ...ticketsOf(s).flatMap((t) => [t.identifier, t.title]), s.repo, AGENTS[s.agent].label].some((f) => f?.toLowerCase().includes(q))
  )
  const byId = new Map(sessions.map((s) => [s.id, s]))
  const said = (hits ?? []).filter((h) => byId.has(h.id))

  const row = (s: Session, detail?: React.ReactNode) => (
    <button
      key={s.id}
      className={`session result ${s.id === activeId ? 'active' : ''}`}
      onClick={() => onOpen(s.id)}
      onContextMenu={(e) => {
        e.preventDefault()
        window.api.sessionMenu(s.id)
      }}
    >
      <span className="result-head">
        <span className={`dot ${sessionState(s)}`} />
        <span className="session-title">{s.title}</span>
        <span className="agent">{AGENTS[s.agent].label}</span>
      </span>
      {detail}
    </button>
  )

  return (
    <nav className="tree results" aria-label="Search results">
      {named.length > 0 && (
        <>
          <div className="results-label">Sessions</div>
          {named.map((s) => row(s, <span className="result-sub mono">{s.ticket?.identifier ?? s.branch}</span>))}
        </>
      )}
      {q.length >= 2 && (
        <>
          <div className="results-label">In conversations and terminals</div>
          {hits === null && <p className="tree-empty">Searching…</p>}
          {hits !== null && said.length === 0 && <p className="tree-empty">Nothing said matches.</p>}
          {said.map((h) =>
            row(
              byId.get(h.id)!,
              h.matches.map((m, i) => (
                <span key={i} className="result-sub">
                  <b>{WHO[m.who]}:</b> <Mark text={m.text} q={q} />
                </span>
              ))
            )
          )}
        </>
      )}
    </nav>
  )
}

function Mark({ text, q }: { text: string; q: string }) {
  const i = text.toLowerCase().indexOf(q)
  if (i < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  )
}
