import { useDialog } from './dialog'
import { useDiscard } from './Discard'
import { cleanError } from './errors'
import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { createPortal } from 'react-dom'
import type { Consent, Person, SharedQueueView, SharedTask, TeamQueues } from '../../shared/sharedqueue'
import { AGENTS, MODEL_NAME, usesClaude, type AgentId, type Project, type Settings } from '../../shared/types'
import { ModelPicker } from './ModelPicker'
import { ProfilePicker } from './Profiles'
import type { ProfileView } from '../../shared/profiles'
import { SupervisorBox } from './SupervisorBox'
import { ProjectPicker } from './ProjectPicker'
import { ConsentBoxes } from './SharedQueues'
import { backdrop } from './backdrop'

const AGENT_IDS = (Object.keys(AGENTS) as AgentId[]).filter((a) => a !== 'shell')
const linesOf = (text: string) => text.split('\n').map((l) => l.trim().slice(0, 4000)).filter(Boolean)

/** Who does what, by line, after the text changed: a line keeps its person when others are added, removed or moved. */
export function carryPeople(was: string[], now: string[], who: Record<number, string>): Record<number, string> {
  const next: Record<number, string> = {}
  const used = new Set<number>()
  const left = now.flatMap((line, i) => {
    const same = was.findIndex((l, at) => l === line && !used.has(at))
    if (same < 0) return [i]
    used.add(same)
    if (who[same] !== undefined) next[i] = who[same]
    return []
  })
  // As many lines as before: the ones that match nothing are being reworded where they stand.
  if (was.length === now.length) for (const i of left) if (!used.has(i) && who[i] !== undefined) next[i] = who[i]
  return next
}

/** What another dialog already knows about the work to plan. */
export interface Prefill {
  profile?: string
  repo: string
  agent: AgentId
  model: string
  text: string
  /** For your own queue, not a work plan. */
  solo?: boolean
  /** Why these tasks are here again (they could not be queued). */
  error?: string
}

/** New tasks for your queue, or a work plan shared with teammates (also how you edit one of yours). */
export function AddTasks({ projects, teams, settings, editing, prefill, onProjects, onClose, onDone, onRefused }: {
  projects: Project[]
  teams: TeamQueues[]
  settings: Settings
  editing?: { team: TeamQueues; queue: SharedQueueView }
  prefill?: Prefill
  onProjects: () => void
  onClose: () => void
  onDone: () => void
  /** A save was refused: the list of plans may be out of date. */
  onRefused?: () => void
}) {
  const [repo, setRepo] = useState(() => (editing ? projects.find((p) => p.key === editing.queue.repo)?.path : prefill?.repo || projects[0]?.path) ?? '')
  const asked = editing?.queue.tasks[0]?.agent ?? prefill?.agent ?? 'claude'
  // A shell does no tasks: your favorite agent does them, or Claude Code.
  const [agent, setAgent] = useState<AgentId>(asked !== 'shell' ? asked : settings.favoriteAgent && settings.favoriteAgent !== 'shell' ? settings.favoriteAgent : 'claude')
  const [model, setModel] = useState(asked === 'shell' ? '' : editing?.queue.tasks[0]?.model ?? prefill?.model ?? '')
  const [profiles, setProfiles] = useState<ProfileView[]>([])
  const [profileId, setProfileId] = useState(prefill?.profile ?? '')
  const [installed, setInstalled] = useState<Partial<Record<AgentId, string | null>> | null>(null)
  useEffect(() => void window.api.agents?.().then((a) => setInstalled(a ?? null), () => {}), [])
  useEffect(() => void window.api.profiles?.().then((v) => setProfiles(v?.profiles ?? []), () => {}), [])
  const [start] = useState(() => editing?.queue.tasks.map((t) => t.prompt).join('\n') ?? '')
  const [text, setText] = useState(editing ? start : prefill?.text ?? '')
  const [parallel, setParallel] = useState(settings.maxParallel > 1)
  const [atOnce, setAtOnce] = useState(Math.max(settings.maxParallel, 2))
  const [budget, setBudget] = useState(settings.queueTokenBudget)
  const [teamId, setTeamId] = useState(editing?.team.teamId ?? (prefill && !prefill.solo ? teams.find((t) => !t.error)?.teamId ?? '' : ''))
  const [name, setName] = useState(editing?.queue.name ?? '')
  const [members, setMembers] = useState<string[]>(editing?.queue.members ?? [])
  const [who, setWho] = useState<Record<number, string>>(() => Object.fromEntries((editing?.queue.tasks ?? []).map((t, i) => [i, t.assignee])))
  const [share, setShare] = useState(!!editing?.queue.share)
  // The version these fields were filled from, whatever the list behind the dialog shows by now.
  const [version] = useState(editing?.queue.version)
  const [consent, setConsent] = useState<Consent>(editing?.queue.consent ?? { send: false, receive: false })
  const [dragged, setDragged] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(prefill?.error ?? '')

  useEffect(() => {
    // A plan keeps its own project, also when this computer has no copy of it.
    const known = editing ? projects.find((p) => p.key === editing.queue.repo) : projects[0]
    if (!repo && known) setRepo(known.path)
  }, [projects])

  const team = teams.find((t) => t.teamId === teamId)
  const lines = linesOf(text)
  const write = (next: string) => (setWho(carryPeople(lines, linesOf(next), who)), setText(next))
  const latest = useRef(lines)
  latest.current = lines
  const typed = editing ? text !== start || name !== editing.queue.name || members.join() !== editing.queue.members.join() || editing.queue.tasks.some((t, i) => who[i] !== t.assignee) : !!(text.trim() || name.trim())
  const { close, ask } = useDiscard(typed, onClose, editing ? 'Your changes to this plan are not saved.' : 'The tasks you wrote are not queued.')
  const dialog = useDialog(close)
  const project = projects.find((p) => p.path === repo)
  const crew: Person[] = team ? [{ id: team.me, name: 'Me' }, ...team.people.filter((p) => members.includes(p.id) && p.id !== team.me)] : []
  const assignee = (i: number) => (crew.some((p) => p.id === who[i]) ? who[i] : who[i] === '' ? '' : team?.me ?? '')
  const badModel = !!model && !MODEL_NAME.test(model)
  // The plan being edited belongs to a project this computer has no copy of.
  const away = editing && !project ? editing.queue.repo : ''
  const missing =
    !repo && !away ? 'Choose a project.'
    : !lines.length ? 'Write at least one task.'
    : badModel ? 'That is not a model name.'
    : team && !name.trim() ? 'Name the plan.'
    : team && !away && !project?.published ? 'Publish the project first.'
    : ''
  const blocked = busy || !!missing

  const saveLimits = async () => {
    await window.api.setSettings({ maxParallel: parallel ? Math.min(20, Math.max(2, atOnce || 2)) : 1, queueTokenBudget: Math.max(0, budget || 0) })
  }
  const submit = async (go: boolean) => {
    if (go && team && away && lines.some((_, i) => assignee(i) === team.me)) return setError(`${away} is not on this computer. Clone it under Project, or give your tasks to someone else, then start the plan.`)
    setBusy(true)
    setError('')
    try {
      await saveLimits()
      if (team) {
        // Each task that was there is matched once, so two identical lines stay two tasks.
        const before = [...(editing?.queue.tasks ?? [])]
        const tasks: SharedTask[] = lines.map((l, i) => {
          const at = before.findIndex((t) => t.prompt === l)
          const old = at < 0 ? undefined : before.splice(at, 1)[0]
          return { id: old?.id ?? '', title: l.slice(0, 120), prompt: l, agent, ...(model && { model }), assignee: assignee(i) }
        })
        await window.api.sharedQueueSave(team.teamId, { id: editing?.queue.id, name: name.trim(), repo: away || project!.key, members, tasks, started: go, share, ...(version && { version }) }, repo, { ...(share ? consent : { send: false, receive: false }), supervisor: consent.supervisor })
      } else {
        const profile = usesClaude(agent) ? profiles.find((p) => p.id === profileId) : undefined
        const chosen = model || profile?.model || settings.agentModels[agent]
        await window.api.queueAdd(lines.map((l) => ({ repo, agent, ...(chosen && { model: chosen }), ...(profile && { profile: profile.id }), title: l.slice(0, 120), prompt: l })))
      }
      onDone()
    } catch (e) {
      setError(cleanError(e))
      setBusy(false)
      // The plan may have changed elsewhere: fetch it, so that opening it again shows what it is now.
      onRefused?.()
    }
  }
  const suggest = async () => {
    setBusy(true)
    setNote('Asking Claude…')
    const about = lines
    try {
      const r = await window.api.sharedQueueSuggest(lines, crew.map((p) => (p.id === team!.me ? { ...p, name: team!.people.find((x) => x.id === p.id)?.name ?? 'Me' } : p)))
      // The answer is for the tasks as they were when you asked.
      if (latest.current.join('\n') !== about.join('\n')) return setNote('The tasks changed meanwhile. Press Suggest again.')
      setWho(Object.fromEntries(r.assignees.map((a, i) => [i, a])))
      setNote(r.by === 'claude' ? 'Claude suggested this split. Change anything you like.' : 'Split evenly (Claude could not be asked).')
    } catch (e) {
      setNote(`No suggestion: ${cleanError(e)}`)
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div className="modal-bg" {...backdrop(onClose, typed)}>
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
        {away && <div className="muted small">This plan is for {away}, which is not on this computer. It stays the plan’s project unless you choose another.</div>}
        </section>
        <section className="form-step" aria-label="What">
          <h3>What</h3>
        <label htmlFor="at-tasks">Tasks <span className="optional">one per line</span></label>
        <textarea id="at-tasks" rows={5} autoFocus placeholder={'Fix the login redirect\nAdd tests for the date parser'} value={text} dir="auto" onChange={(e) => write(e.target.value)} />
        </section>
        <section className="form-step" aria-label="Who">
          <h3>Who</h3>
        <div className="row field-row">
          <label className="grow">Agent
            <select aria-label="Agent" value={agent} onChange={(e) => (setAgent(e.target.value as AgentId), setModel(''))}>
              {AGENT_IDS.map((a) => <option key={a} value={a}>{AGENTS[a].label}{!team && installed && !installed[a] ? ' (not installed)' : ''}</option>)}
            </select>
          </label>
          <label className="grow">Model
            <ModelPicker agent={agent} value={model} fallback={settings.agentModels[agent]} onChange={setModel} />
          </label>
        </div>
        {!team && profiles.length > 0 && usesClaude(agent) && <ProfilePicker id="at-profile" profiles={profiles} value={profileId} onChange={setProfileId} />}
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
            <input id="at-name" dir="auto" value={name} onChange={(e) => setName(e.target.value)} placeholder="Release week" />
            <fieldset>
              <legend>Who is in <span className="optional">only they can see this plan</span></legend>
              <div className="chips">
                {team.people.filter((p) => p.id !== team.me).map((p) => (
                  <label key={p.id} className={`chip ${members.includes(p.id) ? 'on' : ''}`}>
                    <input type="checkbox" checked={members.includes(p.id)} onChange={(e) => setMembers(e.target.checked ? [...members, p.id] : members.filter((m) => m !== p.id))} />
                    {p.name}
                    {p.invited && <span className="muted small"> (not joined yet)</span>}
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
                            <span title={l} dir="auto">{l}</span>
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
            <div className="muted small">Each teammate reads their tasks and approves them before anything runs on their computer. They run once you start the plan; editing a task asks for approval again.</div>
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
          {missing && <span className="form-hint">{missing}</span>}
          <button type="button" onClick={close}>Cancel</button>
          {team ? (
            <>
              <button type="button" disabled={blocked} onClick={() => void submit(false)}>Save and invite</button>
              <button type="button" className="primary" disabled={blocked} onClick={() => void submit(true)}>Start the plan</button>
            </>
          ) : (
            <button className="primary" disabled={blocked}>{lines.length > 1 ? `Queue ${lines.length} tasks` : 'Queue task'}</button>
          )}
        </div>
        {ask}
      </form>
    </div>,
    document.body
  )
}
