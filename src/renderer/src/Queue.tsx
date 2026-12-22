import { useEffect, useState } from 'react'
import { AGENTS, type AgentId, type QueueState, type Session, type Settings } from '../../shared/types'

/** One task a line: run a few at a time, each in its own session. Agents' proposals wait here for your approval. */
export function Queue({ sessions, onOpen, compact }: { sessions: Session[]; onOpen: (id: string) => void; compact?: boolean }) {
  // In the sidebar it folds to its title and how many tasks are still to do.
  const [shown, setShown] = useState(() => !compact || localStorage.getItem('agentdeck.queue') === 'open')
  const [queue, setQueue] = useState<QueueState>({ tasks: [], paused: false, spentTokens: 0 })
  const [settings, setSettings] = useState<Settings | null>(null)
  const [adding, setAdding] = useState(false)
  const [repo, setRepo] = useState('')
  const [agent, setAgent] = useState<AgentId>('claude')
  const [text, setText] = useState('')
  const load = () => void window.api.queue().then(setQueue)
  useEffect(() => {
    load()
    void window.api.settings().then((r) => setSettings(r.settings))
    const t = setInterval(load, 4000)
    return () => clearInterval(t)
  }, [])
  const repos = [...new Set(sessions.map((s) => s.repo))]
  const chosen = repo || repos[0] || ''
  const set = (patch: Partial<Settings>) => void window.api.setSettings(patch).then(setSettings)
  const then = (p: Promise<unknown>) => void p.then(load)

  const add = () => {
    const tasks = text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => ({ repo: chosen, agent, title: l.slice(0, 120), prompt: l }))
    if (!tasks.length) return
    then(window.api.queueAdd(tasks))
    setText('')
    setAdding(false)
  }

  const left = queue.tasks.filter((t) => t.status !== 'done').length
  const proposals = queue.tasks.filter((t) => t.status === 'proposed').length
  const fold = () => (localStorage.setItem('agentdeck.queue', shown ? 'closed' : 'open'), setShown(!shown))
  const overBudget = !!settings?.queueTokenBudget && queue.spentTokens >= settings.queueTokenBudget
  return (
    <section className={compact ? 'queue compact' : 'panel queue'} aria-label="Task queue">
      <div className="queue-head">
        <h2>
          {compact ? (
            <button className="queue-fold" aria-expanded={shown} onClick={fold}>
              <span className="chev">›</span> Task queue{left > 0 && ` · ${left}`}
              {proposals > 0 && <span className="badge" title="Proposed by an agent, waiting for your approval">{proposals}</span>}
            </button>
          ) : (
            'Task queue'
          )}
        </h2>
        {shown && (<>
        {queue.tasks.length > 0 && <button onClick={() => then(window.api.queuePause(!queue.paused && !overBudget))}>{queue.paused || overBudget ? 'Resume' : 'Pause'}</button>}
        <button disabled={!repos.length} title={repos.length ? 'Add tasks' : 'Start one session on a repository first'} onClick={() => setAdding(!adding)}>Add tasks</button>
        </>)}
      </div>
      {shown && (<>
      {overBudget && <p className="warn">Token limit reached. Resume to count again from zero.</p>}
      {adding && (
        <div className="queue-add">
          <select aria-label="Repository" value={chosen} onChange={(e) => setRepo(e.target.value)}>
            {repos.map((r) => <option key={r} value={r}>{r.split(/[\\/]/).pop()}</option>)}
          </select>
          <select aria-label="Agent" value={agent} onChange={(e) => setAgent(e.target.value as AgentId)}>
            {(Object.keys(AGENTS) as AgentId[]).filter((a) => a !== 'shell').map((a) => <option key={a} value={a}>{AGENTS[a].label}</option>)}
          </select>
          <textarea aria-label="Tasks, one per line" rows={4} placeholder="One task per line" value={text} onChange={(e) => setText(e.target.value)} />
          {settings && (
            <div className="row">
              <label>At once <input type="number" min={1} max={20} value={settings.maxParallel} onChange={(e) => set({ maxParallel: Number(e.target.value) })} /></label>
              <label>Token limit <input type="number" min={0} step={100000} value={settings.queueTokenBudget} title="0 means no limit" onChange={(e) => set({ queueTokenBudget: Number(e.target.value) })} /></label>
            </div>
          )}
          <button className="primary" disabled={!text.trim()} onClick={add}>Queue them</button>
        </div>
      )}
      {!queue.tasks.length && !adding && <p className="empty-note">Line up tasks and they run a few at a time, each on its own branch.</p>}
      <ul>
        {queue.tasks.map((t) => (
          <li key={t.id}>
            <span className={`queue-status ${t.status}`}>{t.status}</span>
            {t.sessionId && sessions.some((s) => s.id === t.sessionId) ? (
              <button className="queue-title" onClick={() => onOpen(t.sessionId!)}>{t.title}</button>
            ) : (
              <span className="queue-title">{t.title}</span>
            )}
            {(t.status === 'proposed' || t.status === 'failed') && <button onClick={() => then(window.api.queueApprove(t.id))}>{t.status === 'failed' ? 'Retry' : 'Approve'}</button>}
            <button aria-label={`Remove ${t.title}`} onClick={() => then(window.api.queueRemove(t.id))}>✕</button>
            {t.status === 'proposed' && <pre>{t.prompt}</pre>}
            {t.error && <p className="warn">{t.error}</p>}
          </li>
        ))}
      </ul>
      </>)}
    </section>
  )
}
