import { useDialog } from './dialog'
import { ConfirmDialog } from './Confirm'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { holderOf, isAsked, type Consent, type SharedQueueView, type TeamQueues } from '../../shared/sharedqueue'
import { AGENTS, type Project } from '../../shared/types'
import { backdrop } from './backdrop'
import { cleanError } from './errors'
import { Icon } from './Icon'
import { SupervisorBox } from './SupervisorBox'
import { ProjectPicker } from './ProjectPicker'

const DOT: Record<string, string> = { running: 'working', done: 'done', failed: 'needs-you' }

export const waitingForYou = (teams: TeamQueues[]) => teams.flatMap((t) => t.queues.filter((q) => isAsked(q, t.me))).length

export function ConsentBoxes({ value, onChange }: { value: Consent; onChange: (c: Consent) => void }) {
  return (
    <div className="consent">
      <label className="check-row">
        <input type="checkbox" checked={value.send} onChange={(e) => onChange({ ...value, send: e.target.checked })} />
        Send my agents’ final reports to this plan
      </label>
      <label className="check-row">
        <input type="checkbox" checked={value.receive} onChange={(e) => onChange({ ...value, receive: e.target.checked })} />
        Give my agents my teammates’ reports
      </label>
    </div>
  )
}

/** One row a queue in the menu; its plan opens in a dialog with room to read it. */
export function SharedQueues({ teams, projects, onProjects, onEdit, onChanged, openPlan, onPlanOpened }: {
  teams: TeamQueues[]
  projects: Project[]
  onProjects: () => void
  onEdit: (team: TeamQueues, queue: SharedQueueView) => void
  onChanged: () => void
  /** A plan to open, from a clicked notification. */
  openPlan?: string
  onPlanOpened?: () => void
}) {
  const [openKey, setOpenKey] = useState('')
  useEffect(() => {
    if (!openPlan) return
    setOpenKey(openPlan)
    onPlanOpened?.()
  }, [openPlan])
  const all = teams.flatMap((team) => team.queues.map((queue) => ({ key: `${team.teamId}/${queue.id}`, team, queue })))
  const open = all.find((x) => x.key === openKey)
  return (
    <>
      {all.map(({ key, team, queue: q }) => {
        const done = q.tasks.filter((t) => q.replies.find((r) => r.member === holderOf(q, t))?.tasks[t.id] === 'done').length
        const asked = isAsked(q, team.me)
        return (
          <button key={key} type="button" className="session queue-row" onClick={() => setOpenKey(key)}>
            <Icon name="users" size={12} />
            <span className="session-title" dir="auto">{q.name}</span>
            {asked ? <span className="badge">Approve</span> : <span className="queue-meta">{q.started ? `${done}/${q.tasks.length}` : 'Draft'}</span>}
          </button>
        )
      })}
      {open && (
        <PlanDialog
          key={open.key}
          team={open.team}
          queue={open.queue}
          projects={projects}
          onProjects={onProjects}
          onChanged={onChanged}
          onClose={() => setOpenKey('')}
          onEdit={() => (setOpenKey(''), onEdit(open.team, open.queue))}
        />
      )}
    </>
  )
}

function PlanDialog({ team, queue: q, projects, onProjects, onEdit, onChanged, onClose }: {
  team: TeamQueues
  queue: SharedQueueView
  projects: Project[]
  onProjects: () => void
  onEdit: () => void
  onChanged: () => void
  onClose: () => void
}) {
  const owner = q.owner === team.me
  const name = (id: string) => (id === team.me ? 'You' : team.people.find((p) => p.id === id)?.name ?? 'Former member')
  const [folder, setFolder] = useState('')
  const [consent, setConsent] = useState<Consent>(q.consent)
  const [error, setError] = useState('')
  const dialog = useDialog(onClose)
  const [deleting, setDeleting] = useState(false)
  const copy = folder || projects.find((p) => p.key === q.repo)?.path || ''
  const mine = q.tasks.filter((t) => holderOf(q, t) === team.me)
  const free = q.tasks.filter((t) => !holderOf(q, t))
  const claimable = q.tasks.some((t) => !t.assignee)
  const act = (p: Promise<unknown>, then?: () => void) => void p.then(() => (setError(''), onChanged(), then?.()), (e) => (setError(cleanError(e)), onChanged()))
  const go = (started: boolean) => {
    if (started && (mine.length || (consent.claim && claimable)) && !copy) return setError(`Choose your copy of ${q.repo}: press Edit and pick it.`)
    act(window.api.sharedQueueSave(team.teamId, { id: q.id, name: q.name, repo: q.repo, members: q.members, tasks: q.tasks, started, share: q.share, ...(q.version && { version: q.version }) }, copy, consent))
  }
  const answer = (member: string) => q.replies.find((r) => r.member === member)
  const said = { approved: 'approved', declined: 'declined', changed: 'has not seen the latest changes' }
  const people = [team.me, q.owner, ...q.members, ''].filter((id, i, a) => a.indexOf(id) === i && q.tasks.some((t) => holderOf(q, t) === id))

  return createPortal(
    <div className="modal-bg" {...backdrop(onClose)}>
      <div ref={dialog} className="modal wide plan" role="dialog" aria-modal="true" aria-label={q.name} onClick={(e) => e.stopPropagation()}>
        <h2 dir="auto">{q.name}</h2>
        <div className="muted small">{q.repo} · {team.teamName} · {owner ? 'your plan' : `from ${name(q.owner)}`} · {q.started ? 'running' : 'not started'}</div>
        {people.map((id) => (
          <section key={id} className="plan-person">
            <h3>{id ? name(id) : 'Free to claim'} {id && id !== q.owner && <span className="muted small">{said[answer(id)?.answer as keyof typeof said] ?? (team.people.find((p) => p.id === id)?.invited ? 'invited, not joined yet' : 'not answered')}</span>}</h3>
            <ul>
              {q.tasks.filter((t) => holderOf(q, t) === id).map((t) => {
                const status = answer(id)?.tasks[t.id]
                const report = answer(id)?.reports?.[t.id]
                return (
                  <li key={t.id}>
                    <span className={`dot ${DOT[status ?? ''] ?? ''}`} title={status ?? 'waiting'} />
                    <span className="plan-title" dir="auto">{t.title}</span>
                    <span className="queue-meta">{`${AGENTS[t.agent].label}${t.model ? ` · ${t.model}` : ''}`}</span>
                    {(id === team.me || !id) && !owner && t.prompt !== t.title && <pre dir="auto">{t.prompt}</pre>}
                    {report && <details><summary>Report</summary><pre>{report}</pre></details>}
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {!owner && q.mine === 'changed' && <p className="warn">Your tasks changed since you approved them. Read them again.</p>}
        {!owner && (mine.length > 0 || claimable) && q.mine !== 'approved' && (
          <>
            <label className="muted small" htmlFor="plan-copy">Your copy of this project</label>
            <ProjectPicker id="plan-copy" value={copy} projects={projects.filter((p) => p.key === q.repo)} onChange={setFolder} onProjects={onProjects} />
          </>
        )}
        {claimable && (owner ? !q.started : q.mine !== 'approved') && (
          <label className="check-row">
            <input type="checkbox" checked={!!consent.claim} onChange={(e) => setConsent({ ...consent, claim: e.target.checked })} />
            Let my agents claim free tasks <span className="optional">{free.length} now, one at a time</span>
          </label>
        )}
        {q.share && (mine.length > 0 || claimable) && (owner ? !q.started : q.mine !== 'approved') && <ConsentBoxes value={consent} onChange={setConsent} />}
        <SupervisorBox
          value={consent.supervisor}
          tasks={q.tasks.length}
          onChange={(supervisor) => {
            setConsent({ ...consent, supervisor })
            // Already answered: it starts (or stops) now; otherwise it goes along with Start the plan or Approve.
            if (q.mine === 'approved') act(window.api.sharedQueueSupervise(team.teamId, q.id, supervisor ?? null))
          }}
        />
        {q.supervision && (
          <section className="plan-person">
            <h3>Supervisor <span className="muted small">{q.supervision.reviews.length} of {q.supervision.total} reviewed</span></h3>
            {q.supervision.summary && <pre>{q.supervision.summary}</pre>}
            {q.supervision.reviews.map((r) => <details key={r.taskId}><summary>{r.title}</summary><pre>{r.text}</pre></details>)}
          </section>
        )}
        {error && <div className="warn" role="alert">{error}</div>}
        <div className="row end">
          {owner && <button type="button" className="danger" onClick={() => setDeleting(true)}>Delete…</button>}
          {owner && <button type="button" onClick={onEdit}>Edit</button>}
          {!owner && q.mine !== 'declined' && <button type="button" onClick={() => act(window.api.sharedQueueDecline(team.teamId, q.id))}>{q.mine === 'approved' ? 'Withdraw' : 'Decline'}</button>}
          <button type="button" onClick={onClose}>Close</button>
          {owner && <button type="button" className={q.started ? '' : 'primary'} onClick={() => go(!q.started)}>{q.started ? 'Stop the plan' : 'Start the plan'}</button>}
          {!owner && (mine.length > 0 || claimable) && q.mine !== 'approved' && (
            <button type="button" className="primary" disabled={!copy || (!mine.length && !consent.claim)} title="Lets these tasks, exactly as shown, run on your computer once the plan is started" onClick={() => act(window.api.sharedQueueApprove(team.teamId, q.id, consent.claim ? q.claimHash : q.hash, copy, consent))}>
              {mine.length ? `Approve my ${mine.length} ${mine.length === 1 ? 'task' : 'tasks'}` : 'Join and claim'}
            </button>
          )}
        </div>
      </div>
      {deleting && (
        <ConfirmDialog
          title={`Delete “${q.name}”?`}
          confirmLabel="Delete plan"
          danger
          onCancel={() => setDeleting(false)}
          onConfirm={async () => (await window.api.sharedQueueRemove(team.teamId, q.id), onChanged(), onClose())}
        >
          <p>The plan is removed for everyone in {team.teamName}, with its {q.tasks.length === 1 ? 'task' : `${q.tasks.length} tasks`} and reports. Sessions already started keep running.</p>
        </ConfirmDialog>
      )}
    </div>,
    document.body
  )
}
