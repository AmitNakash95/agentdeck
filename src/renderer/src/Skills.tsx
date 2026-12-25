import { useEffect, useState } from 'react'
import type { SkillsView, TeamSkill, TeamSkillsView } from '../../shared/types'
import { Icon } from './Icon'
import { NoTeam } from './NoTeam'

const clean = (e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** Tools → Team skills: share your skills, approve teammates' (admins), and see what every session gets. */
export function TeamSkills({ onAddTeam }: { onAddTeam?: () => void }) {
  const [view, setView] = useState<SkillsView | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.api.skills().then(setView).catch((e: Error) => setError(clean(e)))
  }, [])

  const act = async (p: Promise<SkillsView>) => {
    setBusy(true)
    setError('')
    try {
      setView(await p)
    } catch (e) {
      setError(clean(e as Error))
    }
    setBusy(false)
  }

  if (!view) return error ? <div className="error">{error}</div> : <p className="muted">Loading skills…</p>
  if (!view.teams.length)
    return (
      <NoTeam icon="book" title="Team skills need a team" onAddTeam={onAddTeam}>
        With a team, you can share a skill from <code>~/.claude/skills</code>. Once an admin approves it, every teammate’s sessions get it.
      </NoTeam>
    )
  return (
    <section className="panel" aria-labelledby="skills-h">
      <header>
        <h2 id="skills-h">
          <Icon name="book" size={15} />
          Team skills
        </h2>
        <span className="muted">
          Share a skill from <code>~/.claude/skills</code> with a team. Once an admin approves it, every teammate's sessions get it in{' '}
          <code>.claude/skills/</code> (kept out of git) and listed in <code>.agentdeck/SKILLS.md</code>.
        </span>
      </header>
      <div className="panel-body">
        {error && <div className="error">{error}</div>}
        {view.teams.map((t) => (
          <TeamBlock key={t.teamId} team={t} local={view.local} busy={busy} act={act} />
        ))}
      </div>
    </section>
  )
}

function TeamBlock({
  team,
  local,
  busy,
  act
}: {
  team: TeamSkillsView
  local: SkillsView['local']
  busy: boolean
  act: (p: Promise<SkillsView>) => Promise<void>
}) {
  const [pick, setPick] = useState('')
  const approved = team.skills.filter((s) => s.status === 'approved')
  const waiting = team.skills.filter((s) => s.status === 'proposed')
  const shareable = local.filter((l) => !team.skills.some((s) => s.name === l.name && s.mine && s.status === 'proposed'))

  return (
    <div className="skills-team">
      <h3>
        <Icon name="users" size={14} />
        {team.teamName}
        {team.admin && <span className="pill">admin</span>}
      </h3>
      {!team.supported ? (
        <p className="muted">Team skills need a team server, which knows who the admin is. Supabase teams share one key, so nobody can approve.</p>
      ) : team.error ? (
        <p className="muted">Could not reach the team: {team.error}</p>
      ) : (
        <>
          {waiting.length > 0 && (
            <div className="skills-group">
              <div className="results-label">{team.admin ? 'Waiting for your approval' : 'Waiting for the admin'}</div>
              {waiting.map((s) => (
                <SkillRow key={s.id} skill={s}>
                  {team.admin ? (
                    <>
                      <button className="ghost" disabled={busy} onClick={() => void act(window.api.decideSkill(team.teamId, s.id, false))}>
                        Reject
                      </button>
                      <button className="primary" disabled={busy} onClick={() => void act(window.api.decideSkill(team.teamId, s.id, true))}>
                        <Icon name="check" size={13} />
                        Approve
                      </button>
                    </>
                  ) : (
                    s.mine && (
                      <button className="ghost" disabled={busy} onClick={() => void act(window.api.removeSkill(team.teamId, s.id))}>
                        Withdraw
                      </button>
                    )
                  )}
                </SkillRow>
              ))}
            </div>
          )}
          <div className="skills-group">
            <div className="results-label">In use by the team</div>
            {approved.length === 0 && <p className="muted small">None yet.</p>}
            {approved.map((s) => (
              <SkillRow key={s.id} skill={s}>
                {team.admin && (
                  <button className="ghost" disabled={busy} onClick={() => confirm(`Remove ${s.name} from ${team.teamName}?`) && void act(window.api.removeSkill(team.teamId, s.id))}>
                    Remove
                  </button>
                )}
              </SkillRow>
            ))}
          </div>
          <div className="row skills-share">
            <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label={`A skill to share with ${team.teamName}`}>
              <option value="">{shareable.length ? 'Share one of your skills…' : 'No skills in ~/.claude/skills'}</option>
              {shareable.map((l) => (
                <option key={l.dir} value={l.dir}>
                  {l.name}
                  {team.skills.some((s) => s.name === l.name && s.status === 'approved') ? ' (update)' : ''}
                </option>
              ))}
            </select>
            <button
              disabled={!pick || busy}
              onClick={() => void act(window.api.shareSkill(team.teamId, pick)).then(() => setPick(''))}
              title={team.admin ? 'You are the admin: it is approved at once.' : 'The admin approves it before teammates get it.'}
            >
              <Icon name="upload" size={13} />
              {team.admin ? 'Share' : 'Propose'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function SkillRow({ skill, children }: { skill: TeamSkill; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="skill">
      <div className="row-item static">
        <button className="ghost disclose" aria-expanded={open} onClick={() => setOpen(!open)} title="Show its files">
          <span className="chev">›</span>
        </button>
        <span className="row-main">
          <strong>{skill.name}</strong>
          <span className="muted">
            {skill.description || 'No description'} · {skill.author}
            {skill.decidedBy && skill.decidedBy !== skill.author ? ` · approved by ${skill.decidedBy}` : ''} · {skill.files.length} file
            {skill.files.length === 1 ? '' : 's'}
          </span>
        </span>
        {children}
      </div>
      {open && (
        <div className="skill-files">
          {skill.files.map((f) => (
            <details key={f.path} open={f.path === 'SKILL.md'}>
              <summary className="mono">{f.path}</summary>
              <pre>{f.content}</pre>
            </details>
          ))}
        </div>
      )}
    </div>
  )
}
