import { useEffect, useState } from 'react'
import type { SharedQueueView, TeamQueues } from '../../shared/sharedqueue'
import type { Project, QueueState, Session, Settings } from '../../shared/types'
import { AddTasks, type Prefill } from './AddTasks'
import { Icon } from './Icon'
import { SharedQueues, waitingForYou } from './SharedQueues'

const DOT: Record<string, string> = { running: 'working', done: 'done', failed: 'needs-you', proposed: 'needs-you' }

/** Your tasks, each run in its own session, and the queues shared with your team. Agents' proposals wait here for your approval. */
export function Queue({ sessions, onOpen, compact, prefill, onPrefilled, openPlan, onPlanOpened }: {
  sessions: Session[]
  onOpen: (id: string) => void
  compact?: boolean
  /** A work plan started elsewhere (New session): opens the dialog with it. */
  prefill?: Prefill | null
  onPrefilled?: () => void
  /** A work plan to show (a clicked invitation). */
  openPlan?: string
  onPlanOpened?: () => void
}) {
  // In the sidebar it folds to its title and how many tasks are still to do.
  const [shown, setShown] = useState(() => !compact || localStorage.getItem('agentdeck.queue') === 'open')
  const [queue, setQueue] = useState<QueueState>({ tasks: [], paused: false, spentTokens: 0 })
  const [settings, setSettings] = useState<Settings | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [teams, setTeams] = useState<TeamQueues[]>([])
  const [adding, setAdding] = useState<{ editing?: { team: TeamQueues; queue: SharedQueueView }; prefill?: Prefill } | null>(null)
  const load = () => void window.api.queue().then(setQueue)
  const loadSettings = () => void window.api.settings().then((r) => setSettings(r.settings))
  const loadProjects = () => void window.api.projects().then((p) => setProjects(p ?? []))
  const loadShared = () => void window.api.sharedQueues().then((t) => setTeams(t ?? []))
  useEffect(() => {
    load()
    loadSettings()
    loadShared()
    const t = setInterval(load, 4000)
    const s = setInterval(loadShared, 20_000)
    return () => (clearInterval(t), clearInterval(s))
  }, [])
  useEffect(() => {
    if (adding || shown) loadProjects()
  }, [!!adding, shown, sessions.length])
  useEffect(() => {
    if (!prefill) return
    loadSettings()
    loadShared()
    setAdding({ prefill })
    onPrefilled?.()
  }, [prefill])
  useEffect(() => {
    if (!openPlan) return
    setShown(true) // the plan's row lives inside the fold
    loadShared()
  }, [openPlan])
  const then = (p: Promise<unknown>) => void p.then(load)
  const open = (next: NonNullable<typeof adding>) => (loadSettings(), loadShared(), setAdding(next))
  const invited = waitingForYou(teams)
  const hasShared = teams.some((t) => t.queues.length)

  const left = queue.tasks.filter((t) => t.status !== 'done').length
  const proposals = queue.tasks.filter((t) => t.status === 'proposed').length
  const fold = () => (localStorage.setItem('agentdeck.queue', shown ? 'closed' : 'open'), setShown(!shown))
  const overBudget = !!settings?.queueTokenBudget && queue.spentTokens >= settings.queueTokenBudget
  const finished = queue.tasks.filter((t) => t.status === 'done')
  return (
    <section className={compact ? 'queue compact' : 'panel queue'} aria-label="Task queue">
      <div className="queue-head">
        <h2>
          {compact ? (
            <button className="queue-fold" aria-expanded={shown} onClick={fold}>
              <span className="chev">›</span> Task queue{left > 0 && <span className="queue-meta">{left}</span>}
              {proposals > 0 && <span className="badge" title="Proposed by an agent, waiting for your approval">{proposals}</span>}
              {invited > 0 && <span className="badge" title="Work plans waiting for your approval">{invited} to approve</span>}
            </button>
          ) : (
            'Task queue'
          )}
        </h2>
        {queue.tasks.length > 0 && (
          <button className="icon-button" aria-label={queue.paused || overBudget ? 'Resume' : 'Pause'} title={queue.paused || overBudget ? 'Resume the queue' : 'Pause: start no more tasks'} onClick={() => then(window.api.queuePause(!queue.paused && !overBudget))}>
            <Icon name={queue.paused || overBudget ? 'play' : 'pause'} size={13} />
          </button>
        )}
        <button className="icon-button" aria-label="Add tasks" title="Add tasks" onClick={() => (!shown && fold(), open({}))}>
          <Icon name="plus" size={14} />
        </button>
      </div>
      {shown && (<>
      {overBudget && <p className="warn">Token limit reached. Resume to count again from zero.</p>}
      {queue.paused && !overBudget && <p className="queue-meta">Paused</p>}
      {!queue.tasks.length && !hasShared && (
        <p className="empty-note">Line up tasks and they run on their own, each on its own branch.</p>
      )}
      <SharedQueues openPlan={openPlan} onPlanOpened={onPlanOpened} teams={teams} projects={projects} onProjects={loadProjects} onEdit={(team, q) => open({ editing: { team, queue: q } })} onChanged={() => (loadShared(), load())} />
      <ul>
        {queue.tasks.map((t) => (
          <li key={t.id}>
            <div className="queue-row">
              <span className={`dot ${DOT[t.status] ?? ''}`} title={t.status} />
              {t.sessionId && sessions.some((s) => s.id === t.sessionId) ? (
                <button className="queue-title" title={t.title} onClick={() => onOpen(t.sessionId!)}>{t.title}</button>
              ) : (
                <span className="queue-title" title={t.title}>{t.title}</span>
              )}
              {(t.status === 'proposed' || t.status === 'failed') && <button className="queue-act" onClick={() => then(window.api.queueApprove(t.id))}>{t.status === 'failed' ? 'Retry' : 'Approve'}</button>}
              <button className="queue-remove" aria-label={`Remove ${t.title}`} title={t.status === 'proposed' ? 'Reject: take it off the queue' : 'Take it off the queue'} onClick={() => then(window.api.queueRemove(t.id))}>
                <Icon name="close" size={11} />
              </button>
            </div>
            {t.status === 'proposed' && <pre>{t.prompt}</pre>}
            {t.error && <p className="warn">{t.error}</p>}
          </li>
        ))}
      </ul>
      {finished.length > 0 && (
        <button type="button" className="link queue-clear" title="Takes finished tasks off this list. Their sessions stay." onClick={() => then(Promise.all(finished.map((t) => window.api.queueRemove(t.id))))}>
          Clear {finished.length} finished
        </button>
      )}
      </>)}
      {adding && settings && (
        <AddTasks
          projects={projects}
          teams={teams}
          settings={settings}
          editing={adding.editing}
          prefill={adding.prefill}
          onProjects={loadProjects}
          onClose={() => setAdding(null)}
          onDone={() => (setAdding(null), load(), loadSettings(), loadShared())}
        />
      )}
    </section>
  )
}
