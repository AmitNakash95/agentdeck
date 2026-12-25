import { useEffect, useState } from 'react'
import type { TeamTool, TeamToolsView } from '../../shared/types'
import { Icon } from './Icon'
import { NoTeam } from './NoTeam'

const clean = (e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
type Row = TeamToolsView['tools'][number]

/**
 * Tools → Team tools: share a tool you use with a team; the admin approves it; each teammate trusts a command after
 * reading it (pinned to that exact content), because a command runs on their computer.
 */
export function TeamTools({ mine, version, onAddTeam }: { mine: TeamTool[]; version: number; onAddTeam?: () => void }) {
  const [teams, setTeams] = useState<TeamToolsView[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = () => window.api.teamTools().then(setTeams).catch((e: Error) => setError(clean(e)))
  useEffect(() => void load(), [version])

  const act = async (p: Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await p
      await load()
    } catch (e) {
      setError(clean(e as Error))
    }
    setBusy(false)
  }

  if (!teams) return error ? <div className="error">{error}</div> : <p className="muted">Loading team tools…</p>
  if (!teams.length)
    return (
      <NoTeam icon="tools" title="Team tools need a team" onAddTeam={onAddTeam}>
        With a team, you can share a tool you use. The admin approves it, and each teammate reads a command and trusts it before it runs on their computer.
      </NoTeam>
    )
  return (
    <section className="panel" aria-labelledby="tt-h">
      <header>
        <h2 id="tt-h">
          <Icon name="tools" size={15} />
          Team tools
        </h2>
        <span className="muted">
          Share a tool with a team. The admin approves it; notes then reach every teammate&apos;s sessions on that project, and a command
          runs on a teammate&apos;s computer only after they read it and trust it.
        </span>
      </header>
      <div className="panel-body">
        {error && <div className="error">{error}</div>}
        {teams.map((t) => (
          <TeamBlock key={t.teamId} team={t} mine={mine} busy={busy} act={act} />
        ))}
      </div>
    </section>
  )
}

function TeamBlock({ team, mine, busy, act }: { team: TeamToolsView; mine: TeamTool[]; busy: boolean; act: (p: Promise<unknown>) => Promise<void> }) {
  const [pick, setPick] = useState('')
  const waiting = team.tools.filter((x) => x.status === 'proposed')
  const approved = team.tools.filter((x) => x.status === 'approved')
  const shareable = mine.filter((m) => !team.tools.some((x) => x.repoKey === m.repoKey && x.name === m.name && x.content === m.content))
  return (
    <div className="skills-team">
      <h3>
        <Icon name="users" size={14} />
        {team.teamName}
        {team.admin && <span className="pill">admin</span>}
      </h3>
      {team.error && <p className="warn">Could not reach the team: {team.error}</p>}
      {waiting.length > 0 && (
        <div className="skills-group">
          <div className="results-label">{team.admin ? 'Waiting for your approval' : 'Waiting for the admin'}</div>
          {waiting.map((x) => (
            <ToolRow key={x.id} tool={x}>
              {team.admin ? (
                <>
                  <button className="ghost" disabled={busy} onClick={() => void act(window.api.decideTool(team.teamId, x.id, false))}>
                    Reject
                  </button>
                  <button className="primary" disabled={busy || x.tampered} onClick={() => void act(window.api.decideTool(team.teamId, x.id, true))}>
                    <Icon name="check" size={13} />
                    Approve
                  </button>
                </>
              ) : (
                x.mine && (
                  <button className="ghost" disabled={busy} onClick={() => void act(window.api.retireTool(team.teamId, x.id))}>
                    Withdraw
                  </button>
                )
              )}
            </ToolRow>
          ))}
        </div>
      )}
      <div className="skills-group">
        <div className="results-label">Approved</div>
        {approved.length === 0 && <p className="muted small">None yet.</p>}
        {approved.map((x) => (
          <ToolRow key={x.id} tool={x}>
            {x.type === 'command' &&
              !x.tampered &&
              (x.trusted ? (
                <button className="ghost" disabled={busy} title="Stop running it in your sessions" onClick={() => void act(window.api.trustTool(x.id, x.sha256, false))}>
                  <Icon name="check" size={13} />
                  Trusted
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={busy}
                  title="Runs in your sessions on this project. Read the script first."
                  onClick={() => void act(window.api.trustTool(x.id, x.sha256, true))}
                >
                  <Icon name="shield" size={13} />
                  {x.changed ? 'Trust the new version' : 'Trust'}
                </button>
              ))}
            {team.admin && (
              <button
                className="ghost"
                disabled={busy}
                onClick={() => confirm(`Retire ${x.name}? It stops on every teammate's computer at the next sync.`) && void act(window.api.retireTool(team.teamId, x.id))}
              >
                Retire
              </button>
            )}
          </ToolRow>
        ))}
      </div>
      <div className="row skills-share">
        <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label={`A tool to share with ${team.teamName}`}>
          <option value="">{shareable.length ? 'Share one of your tools…' : 'No tools of yours to share'}</option>
          {shareable.map((m) => (
            <option key={m.id} value={m.id}>
              {m.type === 'command' ? m.name : m.description.slice(0, 60)} · {m.repoName}
            </option>
          ))}
        </select>
        <button
          disabled={!pick || busy}
          onClick={() => void act(window.api.shareTool(team.teamId, pick)).then(() => setPick(''))}
          title={team.admin ? 'You are the admin: it is approved at once.' : 'The admin approves it before teammates get it.'}
        >
          <Icon name="upload" size={13} />
          {team.admin ? 'Share' : 'Propose'}
        </button>
      </div>
    </div>
  )
}

function ToolRow({ tool, children }: { tool: Row; children?: React.ReactNode }) {
  return (
    <div className="skill">
      <div className="row skill-head">
        <span className="skill-main">
          <strong>{tool.type === 'command' ? <code>.agentdeck/bin/{tool.name}</code> : tool.name}</strong>
          <span className="muted">
            {' '}
            {tool.description} · {tool.repoName} · {tool.author}
            {tool.tampered && <span className="error-text"> · content does not match its hash: refused</span>}
            {tool.changed && <span className="error-text"> · changed since you trusted it</span>}
          </span>
        </span>
        <span className="row">{children}</span>
      </div>
      <details>
        <summary>{tool.type === 'command' ? 'Script' : 'Note'}</summary>
        <pre className="ti-code">{tool.content}</pre>
      </details>
    </div>
  )
}
