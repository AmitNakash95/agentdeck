import { useDialog } from './dialog'
import { useEffect, useState } from 'react'
import type { Session, SessionChanges, SessionMetrics } from '../../shared/types'
import { Icon, type IconName } from './Icon'

/** A compact line of what a session has cost and done: time, your attention, the agent's work, its changes. */

export function duration(ms: number): string {
  const m = Math.round(ms / 60_000)
  if (m < 1) return '<1m'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ${m % 60}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

export function compact(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}k`
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

/** Time in each state, including the stretch still going on. */
export function timing(s: Session, now: number) {
  const t = { working: 0, waiting: 0, waits: 0, ...s.timing }
  const current = s.statusSince ? Math.max(0, now - s.statusSince) : 0
  if (s.status === 'running') t.working += current
  if (s.status === 'waiting') t.waiting += current
  return t
}

const shortModel = (m: string) => m.replace(/^claude-/, '').replace(/-\d{8}$/, '')

/** Past this, every turn re-reads a lot: a fresh conversation is cheaper. */
const HEAVY_CONTEXT = 120_000

const HANDOFF_STEP: Record<NonNullable<Session['handoff']>, string> = {
  finishing: 'Letting it finish…',
  'wrapping-up': 'Wrapping up…',
  exiting: 'Exiting…',
  stopping: 'Stopping…',
  starting: 'Starting fresh…'
}

export function SessionStats({ session, onError }: { session: Session; onError?: (m: string) => void }) {
  const [handing, setHanding] = useState(false)
  const [asking, setAsking] = useState(false)
  const [force, setForce] = useState(false)
  const pop = useDialog(() => setAsking(false))
  const [now, setNow] = useState(Date.now())
  const [metrics, setMetrics] = useState<SessionMetrics | null>(null)
  const [changes, setChanges] = useState<SessionChanges | null>(null)

  useEffect(() => {
    let alive = true
    const load = () => {
      setNow(Date.now())
      void window.api.sessionMetrics(session.id).then((m) => alive && setMetrics(m)).catch(() => {})
      void window.api.insights().then((i) => alive && setChanges(i.changes[session.id] ?? null)).catch(() => {})
    }
    load()
    // Fresh while it works; slower once it is done.
    const every = session.status === 'exited' ? 60_000 : 10_000
    const timer = setInterval(load, every)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [session.id, session.status])

  const t = timing(session, now)
  const pctFull = metrics?.contextWindow ? metrics.context / metrics.contextWindow : 0
  const heavy = !!metrics && (metrics.context >= HEAVY_CONTEXT || pctFull >= 0.6)
  const tokens = metrics ? metrics.tokens.input + metrics.tokens.output + metrics.tokens.cacheRead + metrics.tokens.cacheWrite : 0
  const cached = tokens ? Math.round((metrics!.tokens.cacheRead / tokens) * 100) : 0
  const items: { icon: IconName; text: string; title: string; tone?: string; cls?: string }[] = [
    { icon: 'clock', text: duration(now - session.createdAt), title: `Started ${new Date(session.createdAt).toLocaleString()}` },
    { icon: 'bolt', text: `${duration(t.working)} working`, title: 'Time the agent was producing output', cls: 'opt' },
    {
      icon: 'users',
      text: t.waits ? `waited ${duration(t.waiting)} · ${t.waits}×` : 'never waited',
      title: 'Time it sat waiting for you, and how many times it stopped to ask',
      tone: t.waits ? 'warn' : undefined
    }
  ]
  if (metrics && (metrics.turns || tokens)) {
    items.push({
      icon: 'terminal',
      text: `${metrics.turns} prompt${metrics.turns === 1 ? '' : 's'} · ${compact(metrics.toolCalls)} tool calls`,
      title: 'Messages you sent, and the tools the agent ran (commands, reads, edits)',
      cls: 'opt'
    })
    items.push({
      icon: 'repeat',
      text: `${compact(tokens)} tokens${tokens ? ` · ${cached}% cached` : ''}`,
      title:
        `Input ${compact(metrics.tokens.input)} · output ${compact(metrics.tokens.output)} · ` +
        `read from cache ${compact(metrics.tokens.cacheRead)} · written to cache ${compact(metrics.tokens.cacheWrite)}` +
        (Object.keys(metrics.byModel ?? {}).length > 1
          ? Object.entries(metrics.byModel!).map(([m, t]) => `\n${shortModel(m)}: ${compact(t.input + t.output + t.cacheRead + t.cacheWrite)}`).join('')
          : metrics.model ? `\nModel: ${metrics.model}` : '')
    })
    if (metrics.context) {
      const pct = metrics.contextWindow ? Math.round((metrics.context / metrics.contextWindow) * 100) : 0
      items.push({
        icon: 'book',
        text: `context ${compact(metrics.context)}${pct ? ` · ${pct}%` : ''}`,
        title: 'How much the agent is holding in mind right now. A very full context makes agents forget and slow down.',
        tone: pct >= 80 ? 'warn' : undefined,
        cls: 'opt'
      })
    }
  }
  if (changes && (changes.added || changes.removed || changes.commits)) {
    items.push({
      icon: 'changes',
      text: `+${compact(changes.added)} −${compact(changes.removed)} · ${changes.files} file${changes.files === 1 ? '' : 's'}`,
      title: `${changes.commits} commit${changes.commits === 1 ? '' : 's'} since it branched${changes.uncommitted ? ', plus uncommitted edits' : ''}`
    })
  }

  return (
    <div className="session-stats" role="list" aria-label="Session metrics">
      {items.map((i) => (
        <span key={i.icon} role="listitem" className={`stat-item ${i.tone ?? ''} ${i.cls ?? ''}`} title={i.title}>
          <Icon name={i.icon} size={12} />
          {i.text}
        </span>
      ))}
      {metrics?.model && <span className="stat-item model opt" title={metrics.model}>{shortModel(metrics.model)}</span>}
      {session.agent !== 'shell' && (
        <span className={`handoff-wrap ${metrics?.model ? '' : 'push'}`}>
        <button
          className={`handoff ${heavy ? 'suggested' : ''}`}
          disabled={handing || !!session.handoff}
          aria-expanded={asking}
          title={
            (heavy ? 'This conversation is large: each turn re-reads all of it. ' : '') +
            'Hand off: end this conversation and start a fresh one in the same worktree, briefed on the work so far (your recent requests, the last report, the branch).' +
            (session.handoffs ? ` Handed off ${session.handoffs}× so far.` : '')
          }
          onClick={() => setAsking((a) => !a)}
        >
          <Icon name="restart" size={12} />
          {session.handoff ? HANDOFF_STEP[session.handoff] : handing ? 'Handing off…' : heavy ? 'Hand off to save tokens' : 'Hand off'}
        </button>
        {asking && (
          <div ref={pop} className="handoff-pop" role="dialog" aria-label="Hand off">
            <p>
              AgentDeck asks the agent to stop and say where things stand, waits for it to exit, then starts a fresh conversation in this
              worktree that picks up from there.
            </p>
            <label className="check-row">
              <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
              Stop it right away (skip the wrap-up)
            </label>
            <div className="row end">
              <button onClick={() => setAsking(false)}>Cancel</button>
              <button
                className="primary"
                autoFocus
                onClick={async () => {
                  setAsking(false)
                  setHanding(true)
                  await window.api.handoff(session.id, force).catch((e: Error) => onError?.(e.message))
                  setHanding(false)
                  setForce(false)
                }}
              >
                Hand off
              </button>
            </div>
          </div>
        )}
        </span>
      )}
    </div>
  )
}
