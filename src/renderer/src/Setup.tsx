import { useEffect, useState } from 'react'
import type { EnvironmentCheck } from '../../shared/types'

/** On the first screen: what is missing on this computer and the command that fixes it. */
export function SetupCheck() {
  const [checks, setChecks] = useState<EnvironmentCheck[] | null>(null)
  const [copied, setCopied] = useState('')
  const load = () => (setChecks(null), setCopied(''), void window.api.environment().then(setChecks))
  useEffect(load, [])
  if (!checks) return <p className="muted">Checking your tools…</p>
  return (
    <div className="setup-check">
      <ul>
        {checks.map((c) => (
          <li key={c.id} className={c.ok ? 'ok' : c.required ? 'bad' : 'missing'}>
            <span aria-hidden="true">{c.ok ? '✓' : c.required ? '✕' : '○'}</span>
            <span>{c.label}<span className="sr-only">{c.ok ? ': ready' : ': not ready'}</span></span>
            {c.fix && (
              <span className="setup-fix">
                <code title="Select to copy">{c.fix}</code>
                {c.command && (
                  <button type="button" className="ghost" aria-label={`Copy the command for ${c.label}`} onClick={() => void window.api.copy(c.fix!).then(() => setCopied(c.id))}>
                    {copied === c.id ? 'Copied' : 'Copy'}
                  </button>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      <button onClick={load}>Check again</button>
    </div>
  )
}
