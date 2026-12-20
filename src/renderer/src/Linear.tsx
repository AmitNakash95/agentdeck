import { useEffect, useRef, useState } from 'react'
import type { LinearIssue, LinearStatus } from '../../shared/types'
import { Icon } from './Icon'

const KEY_PAGE = 'https://linear.app/settings/account/security'

/** Settings → Linear: connect with a personal API key. */
export function LinearSection() {
  const [status, setStatus] = useState<LinearStatus | null>(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.api.linearStatus().then(setStatus)
  }, [])

  const connect = async () => {
    setBusy(true)
    const s = await window.api.linearConnect(key)
    setStatus(s)
    if (s.connected) setKey('')
    setBusy(false)
  }

  return (
    <section aria-labelledby="s-linear">
      <h3 id="s-linear">
        <Icon name="ticket" size={15} />
        Linear
      </h3>
      <p className="setting-hint section-hint">
        Start a session from a ticket: New session lists your open tickets, and the agent starts with the ticket as its first
        message.
      </p>
      {status?.connected ? (
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label">Connected as {status.user}</span>
            <span className="setting-hint">
              {status.remembered
                ? 'Your API key is kept encrypted by your system keychain.'
                : 'This computer has no keychain, so the key is kept only until AgentDeck quits.'}
            </span>
          </div>
          <button onClick={() => void window.api.linearDisconnect().then(setStatus)}>Disconnect</button>
        </div>
      ) : (
        <form
          className="linear-connect"
          onSubmit={(e) => {
            e.preventDefault()
            void connect()
          }}
        >
          <label htmlFor="linear-key">Personal API key</label>
          <div className="row">
            <input
              id="linear-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="lin_api_…"
            />
            <button className="primary" disabled={!key.trim() || busy}>
              {busy ? 'Checking…' : 'Connect'}
            </button>
          </div>
          <div className="setting-hint">
            Create one in Linear under{' '}
            <a href={KEY_PAGE} target="_blank" rel="noreferrer">
              Settings → Security & access
            </a>
            . AgentDeck reads your tickets and, if you ask, moves one to In Progress; nothing else.
          </div>
          {status?.error && <div className="error">{status.error}</div>}
        </form>
      )}
    </section>
  )
}

const PRIORITY = ['', 'Urgent', 'High', 'Medium', 'Low']

/** New session → From a Linear ticket: your open tickets, or a search. */
export function TicketPicker({ picked, onPick }: { picked: LinearIssue | null; onPick: (i: LinearIssue | null) => void }) {
  const [connected, setConnected] = useState<boolean | null>(null)
  const [query, setQuery] = useState('')
  const [issues, setIssues] = useState<LinearIssue[] | null>(null)
  const [error, setError] = useState('')
  const asked = useRef(0)

  useEffect(() => {
    void window.api.linearStatus().then((s) => setConnected(s.connected))
  }, [])

  useEffect(() => {
    if (!connected || picked) return
    const n = ++asked.current
    const t = setTimeout(
      () =>
        void window.api
          .linearSearch(query)
          .then((r) => n === asked.current && (setIssues(r), setError('')))
          .catch((e: Error) => n === asked.current && setError(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))),
      query ? 300 : 0
    )
    return () => clearTimeout(t)
  }, [connected, query, picked])

  if (connected === null) return null
  if (!connected) {
    return <div className="setting-hint">Connect Linear in Settings to start sessions from your tickets.</div>
  }
  if (picked) {
    return (
      <div className="ticket picked">
        <Icon name="ticket" size={15} className="accent" />
        <span className="mono">{picked.identifier}</span>
        <span className="ticket-title">{picked.title}</span>
        <button type="button" className="ghost" onClick={() => onPick(null)}>
          Change
        </button>
      </div>
    )
  }
  return (
    <div className="tickets">
      <div className="search">
        <Icon name="search" size={14} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Your open tickets · search or ENG-123" aria-label="Search Linear" />
      </div>
      {error && <div className="error">{error}</div>}
      <ul role="listbox" aria-label="Linear tickets">
        {issues?.length === 0 && <li className="muted empty">{query ? 'No tickets match.' : 'No open tickets assigned to you.'}</li>}
        {issues?.map((i) => (
          <li key={i.id}>
            <button type="button" role="option" aria-selected={false} className="ticket" onClick={() => onPick(i)}>
              <span className="mono">{i.identifier}</span>
              <span className="ticket-title">{i.title}</span>
              <span className="muted">{[PRIORITY[i.priority], i.state].filter(Boolean).join(' · ')}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
