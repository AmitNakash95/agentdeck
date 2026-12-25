import { useEffect, useState } from 'react'
import { runSummary, type AgentRun, type ItemStatus } from '../../shared/agents'
import { Icon } from './Icon'

const MARK: Record<ItemStatus, { sign: string; label: string }> = {
  passed: { sign: '✓', label: 'Passed' },
  failed: { sign: '✗', label: 'Failed' },
  not_checked: { sign: '?', label: 'Not checked' }
}

/** What your agents reported in this session: every checklist item, never shown as complete when one was skipped. */
export function AgentRuns({ sessionId }: { sessionId: string }) {
  const [runs, setRuns] = useState<AgentRun[]>([])
  const [open, setOpen] = useState('')
  useEffect(() => {
    let stale = false
    setRuns([])
    setOpen('')
    const read = () => void window.api.agentRuns?.(sessionId).then((r) => !stale && setRuns(r ?? []))
    read()
    const t = setInterval(read, 3000)
    return () => {
      stale = true
      clearInterval(t)
    }
  }, [sessionId])
  if (!runs.length) return null
  // The latest run of each agent: an older pass says nothing about the work as it is now.
  const latest = runs.filter((r, i) => runs.findIndex((x) => x.agentId === r.agentId) === i)
  return (
    <section className="agent-runs" aria-label="Agent reports">
      {latest.map((run) => (
        <div key={run.id} className={`agent-run ${run.state}`}>
          <button className="disclosure sub-head" aria-expanded={open === run.id} onClick={() => setOpen(open === run.id ? '' : run.id)}>
            <span className="chev">›</span>
            <Icon name="agent" size={13} />
            <strong>{run.title}</strong>
            <span className="run-state">{runSummary(run)}</span>
          </button>
          {open === run.id && (
            <div className="run-detail">
              {run.warning && <p className="run-warning">{run.warning}</p>}
              <ol>
                {run.checklist.map((item, i) => {
                  const r = run.results[i]
                  return (
                    <li key={i} className={r?.status ?? 'not_checked'}>
                      <span className="run-mark" title={r ? MARK[r.status].label : 'No report'}>
                        {r ? MARK[r.status].sign : '·'}
                        <span className="sr-only">{r ? MARK[r.status].label : 'No report'}</span>
                      </span>
                      <span>
                        {item}
                        {r && <span className="muted run-note">{r.note}</span>}
                      </span>
                    </li>
                  )
                })}
              </ol>
              {run.summary && <p>{run.summary}</p>}
              <p className="muted">
                {new Date(run.at).toLocaleString()} · run {run.id}. This is what the agent reported: evidence for you to check, not a
                guarantee that nothing was missed.
              </p>
            </div>
          )}
        </div>
      ))}
    </section>
  )
}
