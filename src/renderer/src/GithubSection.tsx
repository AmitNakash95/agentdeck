import { useEffect, useState } from 'react'
import type { GithubStatus } from '../../shared/types'
import { Icon } from './Icon'

/** Settings → Connections → GitHub: who you are signed in as, and how to sign in. AgentDeck keeps no token of its own. */
export function GithubSection() {
  const [status, setStatus] = useState<GithubStatus | null>(null)
  const [busy, setBusy] = useState(true)
  const check = (fresh?: boolean) => {
    setBusy(true)
    void window.api.githubStatus(fresh).then(setStatus, () => {}).finally(() => setBusy(false))
  }
  useEffect(() => check(true), [])

  return (
    <section aria-labelledby="s-github">
      <h3 id="s-github">
        <Icon name="ticket" size={15} />
        GitHub
      </h3>
      <p className="setting-hint section-hint">
        Clone your repositories and start sessions from your issues. AgentDeck uses the sign-in of the GitHub CLI (<code>gh</code>) on this computer and keeps no token of its own.
      </p>
      <div className="setting">
        <div className="setting-text">
          {status?.state === 'ready' ? (
            <>
              <span className="setting-label">Connected as {status.name} ({status.login})</span>
              <span className="setting-hint">To sign out or change account, run <code>gh auth logout</code> in a terminal.</span>
            </>
          ) : status?.state === 'no-cli' ? (
            <>
              <span className="setting-label">The GitHub CLI is not installed</span>
              <span className="setting-hint">
                Install it from <a href="https://cli.github.com" target="_blank" rel="noreferrer">cli.github.com</a>, run <code>gh auth login</code>, then check again.
              </span>
            </>
          ) : status?.state === 'signed-out' ? (
            <>
              <span className="setting-label">Not signed in</span>
              <span className="setting-hint">Run <code>gh auth login</code> in a terminal, then check again.</span>
            </>
          ) : (
            <span className="setting-label">{busy ? 'Checking…' : 'Could not check GitHub.'}</span>
          )}
        </div>
        <button disabled={busy} onClick={() => check(true)}>Check again</button>
      </div>
    </section>
  )
}
