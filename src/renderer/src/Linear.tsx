import { useEffect, useState } from 'react'
import type { LinearStatus } from '../../shared/types'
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
        Start work from a ticket: press Tickets to filter, search and sort your team’s open tickets. The agent starts with the
        ticket as its first message.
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
