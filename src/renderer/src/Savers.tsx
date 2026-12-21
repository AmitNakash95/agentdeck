import { useEffect, useState } from 'react'
import type { SaverInfo, SaversView } from '../../shared/types'
import { Icon } from './Icon'

const clean = (e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/**
 * Tools → Token savers: small read-only scripts that give an agent a short answer. Off until you switch one on for a
 * project (or, on a team server, its admin for the team). They are written to `.agentdeck/bin` like team tools.
 */
export function Savers() {
  const [view, setView] = useState<SaversView | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.api.savers().then(setView).catch((e: Error) => setError(clean(e)))
  }, [])

  const act = async (p: Promise<SaversView>) => {
    setBusy(true)
    setError('')
    try {
      setView(await p)
    } catch (e) {
      setError(clean(e as Error))
    }
    setBusy(false)
  }

  if (!view) return <div className="panel">{error ? <div className="error">{error}</div> : <p className="muted small">Reading…</p>}</div>
  const name = (id: string) => view.catalog.find((s) => s.id === id)?.title ?? id
  return (
    <div className="savers">
      {error && <div className="error">{error}</div>}
      <section className="panel" aria-labelledby="ts-h">
        <header>
          <h2 id="ts-h">
            <Icon name="bolt" size={15} />
            Token savers
          </h2>
          <span className="muted">
            Small scripts that give your agents a short answer where a long one would cost tokens: one pull request instead of its logs, one
            function instead of a whole file. They only read, run on this computer with your own <code>gh</code> and Linear key, and are all
            off until you switch them on. Switched on, a saver is written to <code>.agentdeck/bin</code> with a line in <code>TOOLS.md</code>{' '}
            for that project&apos;s sessions. Nothing is sent to AgentDeck or anyone else.
          </span>
        </header>
        <div className="panel-body">
          {view.catalog.map((s) => (
            <SaverCard key={s.id} saver={s} />
          ))}
        </div>
      </section>

      <section className="panel" aria-labelledby="ts-proj">
        <header>
          <h2 id="ts-proj">
            <Icon name="folder" size={15} />
            For you, per project
          </h2>
          <span className="muted">Running sessions can use a saver&apos;s commands at once; new sessions are also told about them in TOOLS.md. Switch it off to remove it.</span>
        </header>
        <div className="panel-body">
          {view.projects.length === 0 && <p className="muted small">Projects appear here once you have a session on them.</p>}
          {view.projects.map((p) => (
            <div key={p.repoKey} className="row-item static" style={{ flexWrap: 'wrap' }}>
              <span className="row-main">
                <strong>{p.repoName}</strong>
                <span className="muted">{p.repoKey}</span>
              </span>
              {view.catalog.map((s) => (
                <label key={s.id} className="row" style={{ gap: 6 }}>
                  <span className="small">{s.title}</span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="switch"
                    aria-label={`${s.title} for ${p.repoName}`}
                    checked={p.enabled.includes(s.id)}
                    disabled={busy}
                    onChange={(e) => void act(window.api.setSaver(p.repoKey, s.id, e.target.checked))}
                  />
                </label>
              ))}
            </div>
          ))}
        </div>
      </section>

      {view.teams.map((t) => (
        <section key={t.teamId} className="panel" aria-label={`Token savers for ${t.teamName}`}>
          <header>
            <h2>
              <Icon name="users" size={15} />
              {t.teamName}
              {t.admin && <span className="pill">admin</span>}
            </h2>
            <span className="muted">
              {t.admin
                ? 'Switched on here, a saver reaches every member’s sessions on this team. Only its name is shared: each member’s own AgentDeck supplies the script.'
                : 'Your team admin chooses which savers are on for the team. You can turn one off on this computer.'}
            </span>
          </header>
          <div className="panel-body">
            {t.error && <p className="muted small">Could not reach the team: {t.error}</p>}
            {view.catalog.map((s) => {
              const on = t.enabled.includes(s.id)
              const off = view.optOut.includes(s.id)
              return (
                <label key={s.id} className="row-item static">
                  <span className="row-main">
                    <strong>{s.title}</strong>
                    <span className="muted">
                      {t.admin ? s.summary : on ? (off ? 'On for the team, turned off on this computer' : 'On for the team') : 'Off for the team'}
                    </span>
                  </span>
                  {t.admin ? (
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      aria-label={`${s.title} for ${t.teamName}`}
                      checked={on}
                      disabled={busy}
                      onChange={(e) => void act(window.api.setTeamSaver(t.teamId, s.id, e.target.checked))}
                    />
                  ) : (
                    on && (
                      <input
                        type="checkbox"
                        role="switch"
                        className="switch"
                        aria-label={`${s.title} on this computer`}
                        checked={!off}
                        disabled={busy}
                        onChange={(e) => void act(window.api.optOutSaver(s.id, !e.target.checked))}
                      />
                    )
                  )}
                </label>
              )
            })}
            {!t.admin && t.enabled.length > 0 && (
              <p className="muted small">
                On now: {t.enabled.map(name).join(', ')}.
              </p>
            )}
          </div>
        </section>
      ))}
    </div>
  )
}

function SaverCard({ saver }: { saver: SaverInfo }) {
  const [source, setSource] = useState<{ name: string; content: string }[] | null>(null)
  return (
    <div className="row-item static" style={{ alignItems: 'flex-start' }}>
      <Icon name="terminal" size={16} className="muted-icon" />
      <span className="row-main">
        <strong>{saver.title}</strong>
        <span className="muted">{saver.summary}</span>
        <span className="muted small">
          Commands: {saver.commands.map((c) => c.name).join(', ')} · Needs: {saver.needs}
        </span>
        <details onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && !source && void window.api.saverSource(saver.id).then(setSource)}>
          <summary className="small">Read the code</summary>
          <p className="muted small">
            Fingerprint (sha256): <code>{saver.sha256.slice(0, 16)}</code>. Compare with <code>shasum -a 256 .agentdeck/bin/{saver.commands[0]?.name}</code>
            {saver.commands.length > 1 ? ' (one digest per command)' : ''}: <code>{saver.commands[0]?.sha256.slice(0, 16)}</code>.
          </p>
          {source?.map((c) => (
            <pre key={c.name} aria-label={`${c.name} source`} style={{ maxHeight: 260, overflow: 'auto', fontSize: 11 }}>
              {c.content}
            </pre>
          ))}
        </details>
      </span>
    </div>
  )
}
