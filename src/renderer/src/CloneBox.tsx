import { useEffect, useState } from 'react'
import type { GithubRepo, GithubStatus } from '../../shared/types'

const short = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** Pick one of your GitHub repositories (or name any as owner/name) and clone it. */
export function CloneBox({ onCloned }: { onCloned: (path: string) => void }) {
  const [status, setStatus] = useState<GithubStatus | null>(null)
  const [repos, setRepos] = useState<GithubRepo[] | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const connect = (fresh: boolean) => {
    setStatus(null)
    setError('')
    void window.api.githubStatus(fresh).then(
      (s) => {
        setStatus(s)
        if (s.state === 'ready') void window.api.githubRepos().then(setRepos, (e) => (setRepos([]), setError(short(e))))
      },
      (e) => setError(short(e))
    )
  }
  useEffect(() => connect(false), [])

  const clone = (name: string) => {
    setBusy(name)
    setError('')
    void window.api.githubClone(name).then(
      (path) => (setBusy(''), path && onCloned(path)),
      (e) => (setBusy(''), setError(short(e)))
    )
  }

  if (!status) return error ? <div className="warn" role="alert">{error}</div> : <div className="muted small">Checking GitHub…</div>
  if (status.state !== 'ready')
    return (
      <div className="clone">
        <div className="muted small">
          {status.state === 'no-cli' ? 'Install the GitHub CLI from cli.github.com, then run ' : 'To connect GitHub, run '}
          <code>gh auth login</code> in a terminal.
        </div>
        <button type="button" onClick={() => connect(true)}>Check again</button>
      </div>
    )
  const q = query.trim()
  const found = (repos ?? []).filter((r) => r.name.toLowerCase().includes(q.toLowerCase()))
  const other = /^[\w-]+\/[\w.-]+$/.test(q) && !found.some((r) => r.name.toLowerCase() === q.toLowerCase())
  return (
    <div className="clone">
      <input aria-label="Search your repositories" placeholder="Search your repositories, or type owner/name" value={query} autoFocus spellCheck={false} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
      <ul aria-label="Repositories">
        {other && (
          <li>
            <button type="button" disabled={!!busy} onClick={() => clone(q)}>{busy === q ? 'Cloning…' : `Clone ${q}`}</button>
          </li>
        )}
        {found.slice(0, 30).map((r) => (
          <li key={r.name}>
            <button type="button" disabled={!!busy} title={r.description} onClick={() => clone(r.name)}>
              {busy === r.name ? `Cloning ${r.name}…` : r.name}
              {r.private && <span className="optional">private</span>}
            </button>
          </li>
        ))}
      </ul>
      {!repos && <div className="muted small">Loading your repositories…</div>}
      {repos && !found.length && !other && <div className="muted small">Nothing matches.</div>}
      {error && <div className="warn" role="alert">{error}</div>}
    </div>
  )
}
