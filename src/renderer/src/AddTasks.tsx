import { useDialog } from './dialog'
import { useEffect, useState } from 'react'
import { Icon } from './Icon'
import { createPortal } from 'react-dom'
import type { Consent, Person, SharedQueueView, SharedTask, TeamQueues } from '../../shared/sharedqueue'
import { AGENTS, MODEL_NAME, type AgentId, type Project, type Settings } from '../../shared/types'
import { ModelPicker } from './ModelPicker'
import { ProfilePicker } from './Profiles'
import type { ProfileView } from '../../shared/profiles'
import { SupervisorBox } from './SupervisorBox'
import { ProjectPicker } from './ProjectPicker'
import { ConsentBoxes } from './SharedQueues'
import { backdrop } from './backdrop'

const AGENT_IDS = (Object.keys(AGENTS) as AgentId[]).filter((a) => a !== 'shell')
const short = (s: string) => s.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** What another dialog already knows about the work to plan. */
export interface Prefill {
  profile?: string
  repo: string
  agent: AgentId
  model: string
  text: string
  /** For your own queue, not a work plan. */
  solo?: boolean
}

/** New tasks for your queue, or a work plan shared with teammates (also how you edit one of yours). */
export function AddTasks({ projects, teams, settings, editing, prefill, onProjects, onClose, onDone }: {
  projects: Project[]
  teams: TeamQueues[]
  settings: Settings
  editing?: { team: TeamQueues; queue: SharedQueueView }
  prefill?: Prefill
  onProjects: () => void
  onClose: () => void
  onDone: () => void
}) {
  const [repo, setRepo] = useState(() => (editing ? projects.find((p) => p.key === editing.queue.repo)?.path : prefill?.repo || projects[0]?.path) ?? '')
  const [agent, setAgent] = useState<AgentId>(editing?.queue.tasks[0]?.agent ?? prefill?.agent ?? 'claude')
  const [model, setModel] = useState(editing?.queue.tasks[0]?.model ?? prefill?.model ?? '')
  const [profiles, setProfiles] = useState<ProfileView[]>([])
  const [profileId, setProfileId] = useState(prefill?.profile ?? '')
  useEffect(() => void window.api.profiles?.().then((v) => setProfiles(v?.profiles ?? []), () => {}), [])
  const [text, setText] = useState(editing?.queue.tasks.map((t) => t.prompt).join('\n') ?? prefill?.text ?? '')
  const [parallel, setParallel] = useState(settings.maxParallel > 1)
  const [atOnce, setAtOnce] = useState(Math.max(settings.maxParallel, 2))
  const [budget, setBudget] = useState(settings.queueTokenBudget)
  const [teamId, setTeamId] = useState(editing?.team.teamId ?? (prefill && !prefill.solo ? teams.find((t) => !t.error)?.teamId ?? '' : ''))
  const [name, setName] = useState(editing?.queue.name ?? '')
  const [members, setMembers] = useState<string[]>(editing?.queue.members ?? [])
  const [who, setWho] = useState<Record<number, string>>(() => Object.fromEntries((editing?.queue.tasks ?? []).map((t, i) => [i, t.assignee])))
  const [share, setShare] = useState(!!editing?.queue.share)
  const [consent, setConsent] = useState<Consent>(editing?.queue.consent ?? { send: false, receive: false })
  const [dragged, setDragged] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!repo && projects[0]) setRepo(projects[0].path)
  }, [projects])
  const dialog = useDialog(onClose)

  const team = teams.find((t) => t.teamId === teamId)
  const lines = text.split('\n').map((l) => l.trim().slice(0, 4000)).filter(Boolean)
  const project = projects.find((p) => p.path === repo)
  const crew: Person[] = team ? [{ id: team.me, name: 'Me' }, ...team.people.filter((p) => members.includes(p.id) && p.id !== team.me)] : []
  const assignee = (i: number) => (crew.some((p) => p.id === who[i]) ? who[i] : who[i] === '' ? '' : team?.me ?? '')
  const badModel = !!model && !MODEL_NAME.test(model)
  const blocked = !repo || !lines.length || busy || badModel || (!!team && (!name.trim() || !project?.published))

  const saveLimits = async () => {
    await window.api.setSettings({ maxParallel: parallel ? Math.min(20, Math.max(2, atOnce || 2)) : 1, queueTokenBudget: Math.max(0, budget || 0) })
  }
  const submit = async (go: boolean) => {
    setBusy(true)
    setError('')
    try {
      await saveLimits()
      if (team) {
        const before = editing?.queue.tasks ?? []
        const tasks: SharedTask[] = lines.map((l, i) => {
          const old = before.find((t) => t.prompt === l)
          return { id: old?.id ?? '', title: l.slice(0, 120), prompt: l, agent, ...(model && { model }), assignee: assignee(i) }
        })
        await window.api.sharedQueueSave(team.teamId, { id: editing?.queue.id, name: name.trim(), repo: project!.key, members, tasks, started: go, share }, repo, { ...(share ? consent : { send: false, receive: false }), supervisor: consent.supervisor })
      } else {
        const profile = agent === 'claude' || agent === 'ollama' ? profiles.find((p) => p.id === profileId) : undefined
        const chosen = model || profile?.model || settings.agentModels[agent]
        await window.api.queueAdd(lines.map((l) => ({ repo, agent, ...(chosen && { model: chosen }), ...(profile && { profile: profile.id }), title: l.slice(0, 120), prompt: l })))
      }
      onDone()
    } catch (e) {
      setError(short((e as Error).message))
      setBusy(false)
    }
  }
  const suggest = async () => {
    setBusy(true)
    setNote('Asking Claude…')
    const r = await window.api.sharedQueueSuggest(lines, crew.map((p) => (p.id === team!.me ? { ...p, name: team!.people.find((x) => x.id === p.id)?.name ?? 'Me' } : p)))
    setWho(Object.fromEntries(r.assignees.map((a, i) => [i, a])))
    setNote(r.by === 'claude' ? 'Claude suggested this split. Change anything you like.' : 'Split evenly (Claude could not be asked).')
    setBusy(false)
  }

  return createPortal(
    <div className="modal-bg" {...backdrop(onClose, !!text.trim())}>
      <form ref={dialog} className="modal wide add-tasks" role="dialog" aria-modal="true" aria-label={editing ? 'Edit work plan' : 'Add tasks'} onClick={(e) => e.stopPropagation()} onSubmit={(e) => (e.preventDefault(), !blocked && void submit(!team))}>
        <h2>{editing ? 'Edit work plan' : team ? 'Work plan' : 'Add tasks'}</h2>
        <p className="modal-sub">{team ? 'Split tasks between you and your teammates, each with their own agents.' : 'Each line runs as its own session, on its own branch.'}</p>
        {!editing && teams.length > 0 && (
          <div className="tabs" role="group" aria-label="Mode">
            <button type="button" className={teamId ? '' : 'on'} aria-pressed={!teamId} onClick={() => (setTeamId(''), setWho({}))}><Icon name="person" size={14} />Just me</button>
            <button type="button" className={teamId ? 'on' : ''} aria-pressed={!!teamId} onClick={() => !teamId && setTeamId(teams[0].teamId)}><Icon name="users" size={14} />Work plan with teammates</button>
          </div>
        )}
        <section className="form-step" aria-label="Where">
          <h3>Where</h3>
        <label htmlFor="at-repo">Project</label>
        <ProjectPicker id="at-repo" value={repo} projects={projects} teamId={teamId} onChange={setRepo} onProjects={onProjects} />
        </section>
        <section className="form-step" aria-label="What">
          <h3>What</h3>
        <label htmlFor="at-tasks">Tasks <span className="optional">one per line</span></label>
        <textarea id="at-tasks" rows={5} autoFocus placeholder={'Fix the login redirect\nAdd tests for the date parser'} value={text} onChange={(e) => setText(e.target.value)} />
        </section>
        <section className="form-step" aria-label="Who">
          <h3>Who</h3>
        <div className="row field-row">
          <label className="grow">Agent
            <select aria-label="Agent" value={agent} onChange={(e) => (setAgent(e.target.value as AgentId), setModel(''))}>
              {AGENT_IDS.map((a) => <option key={a} value={a}>{AGENTS[a].label}</option>)}
            </select>
          </label>
          <label className="grow">Model
            <ModelPicker agent={agent} value={model} fallback={settings.agentModels[agent]} onChange={setModel} />
          </label>
        </div>
        {!team && profiles.length > 0 && (agent === 'claude' || agent === 'ollama') && <ProfilePicker id="at-profile" profiles={profiles} value={profileId} onChange={setProfileId} />}
        {team && profileId && <p className="muted small">Tasks shared with teammates do not use your profile: it is yours only.</p>}
        </section>

        {team && (
          <div className="share-box">
            {team.error && <div className="warn">{team.error}</div>}
            {project && !project.published && <div className="warn">Publish this project first: teammates need a shared copy to work in.</div>}
            {teams.length > 1 && !editing && (
              <>
                <label htmlFor="at-team">Team</label>
                <select id="at-team" value={teamId} onChange={(e) => (setTeamId(e.target.value), setMembers([]), setWho({}))}>
                  {teams.map((t) => <option key={t.teamId} value={t.teamId}>{t.teamName}</option>)}
                </select>
              </>
            )}
            <label htmlFor="at-name">Plan name</label>
            <input id="at-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Release week" />
            <fieldset>
              <legend>Who is in <span className="optional">only they can see this plan</span></legend>
              <div className="chips">
                {team.people.filter((p) => p.id !== team.me).map((p) => (
                  <label key={p.id} className={`chip ${members.includes(p.id) ? 'on' : ''}`}>
                    <input type="checkbox" checked={members.includes(p.id)} onChange={(e) => setMembers(e.target.checked ? [...members, p.id] : members.filter((m) => m !== p.id))} />
                    {p.name}
                  </label>
                ))}
              </div>
            </fieldset>
            {lines.length > 0 && (
              <>
                <div className="row field-row share-head">
                  <span className="grow">Who does what <span className="optional">drag a task, or pick from its list</span></span>
                  <button type="button" disabled={busy || crew.length < 2} onClick={() => void suggest()}>Suggest</button>
                </div>
                {note && <div className="muted small">{note}</div>}
                <div className="board">
                  {[...crew, { id: '', name: 'Unassigned' }].map((person) => {
                    const theirs = lines.map((l, i) => ({ l, i })).filter(({ i }) => assignee(i) === person.id)
                    if (!person.id && !theirs.length) return null
                    return (
                      <section
                        key={person.id}
                        aria-label={person.name}
                        onDragOver={(e) => dragged !== null && e.preventDefault()}
                        onDrop={(e) => (e.preventDefault(), dragged !== null && setWho({ ...who, [dragged]: person.id }), setDragged(null))}
                      >
                        <h3>{person.name} <span className="queue-meta">{theirs.length}</span></h3>
                        {theirs.map(({ l, i }) => (
                          <div key={i} className="card" draggable onDragStart={() => setDragged(i)} onDragEnd={() => setDragged(null)}>
                            <span title={l}>{l}</span>
                            <select aria-label={`Who does: ${l}`} value={assignee(i)} onChange={(e) => setWho({ ...who, [i]: e.target.value })}>
                              <option value="">Unassigned</option>
                              {crew.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </select>
                          </div>
                        ))}
                      </section>
                    )
                  })}
                </div>
              </>
            )}
            <label className="check-row">
              <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
              Let agents pass reports to each other <span className="optional">each person still decides for their own</span>
            </label>
            {share && <ConsentBoxes value={consent} onChange={setConsent} />}
            <SupervisorBox value={consent.supervisor} tasks={lines.length} onChange={(supervisor) => setConsent({ ...consent, supervisor })} />
            <div className="muted small">Each teammate reads their tasks and approves them before anything runs on their computer. Go starts them; editing a task asks for approval again.</div>
          </div>
        )}

        <label className="check-row">
          <input type="checkbox" checked={parallel} onChange={(e) => setParallel(e.target.checked)} />
          Run in parallel <span className="optional">{team ? 'on your computer' : 'several tasks at the same time'}</span>
        </label>
        {parallel && (
          <label className="inline">At once <input type="number" min={2} max={20} value={atOnce} onChange={(e) => setAtOnce(Number(e.target.value))} /></label>
        )}

        <details className="more-options">
          <summary>Limits <span className="optional">token budget for the queue</span></summary>
          <div className="more-body">
          <label className="inline">Token limit <input type="number" min={0} step={100000} value={budget} title="0 means no limit" onChange={(e) => setBudget(Number(e.target.value))} /></label>
          </div>
        </details>

        {error && <div className="warn" role="alert">{error}</div>}
        <div className="row end">
          {(!repo || !lines.length) && <span className="form-hint">{!repo ? 'Choose a project.' : 'Write at least one task.'}</span>}
          <button type="button" onClick={onClose}>Cancel</button>
          {team ? (
            <>
              <button type="button" disabled={blocked} onClick={() => void submit(false)}>Save and invite</button>
              <button type="button" className="primary" disabled={blocked} onClick={() => void submit(true)}>Go</button>
            </>
          ) : (
            <button className="primary" disabled={blocked}>{lines.length > 1 ? `Queue ${lines.length} tasks` : 'Queue task'}</button>
          )}
        </div>
      </form>
    </div>,
    document.body
  )
}
