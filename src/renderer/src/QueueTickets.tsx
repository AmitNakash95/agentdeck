import { useEffect, useState } from 'react'
import { AGENTS, type AgentId, type Project, type Settings, type Ticket } from '../../shared/types'
import { ModelPicker } from './ModelPicker'
import { ProjectPicker } from './ProjectPicker'
import { rememberTicketRepo, repoForTicket } from './tickets'

const AGENT_IDS = (Object.keys(AGENTS) as AgentId[]).filter((a) => a !== 'shell')
const short = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** The ticked tickets, queued as one session each: a project for each, one agent for all, one after another or side by side. */
export function QueueTickets({ tickets, onRemove, onReorder, onQueued, onCancel }: {
  tickets: Ticket[]
  onRemove: (i: Ticket) => void
  /** The order one session works through them. */
  onReorder: (next: Ticket[]) => void
  onQueued: (count: number) => void
  onCancel: () => void
}) {
  const [projects, setProjects] = useState<Project[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)
  const [own, setOwn] = useState<Record<string, string>>({})
  const [rest, setRest] = useState('')
  const [agent, setAgent] = useState<AgentId>('claude')
  const [model, setModel] = useState('')
  const [parallel, setParallel] = useState(false)
  const [atOnce, setAtOnce] = useState(2)
  const [move, setMove] = useState(localStorage.getItem('agentdeck.startTicket') !== 'false')
  const [asOne, setAsOne] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const loadProjects = () => void window.api.projects().then(setProjects, (e) => setError(short(e)))

  useEffect(() => {
    loadProjects()
    void window.api.settings().then(({ settings: s }) => {
      setSettings(s)
      setParallel(s.maxParallel > 1)
      setAtOnce(Math.max(s.maxParallel, 2))
    })
  }, [])

  const repoOf = (i: Ticket) => own[i.id] ?? (repoForTicket(i, projects) || rest)
  const linear = tickets.some((i) => !i.identifier.includes('#'))
  // One session has one project: not offered when the tickets already point to different ones.
  const distinct = [...new Set(tickets.map(repoOf).filter(Boolean))]
  const mixed = distinct.length > 1
  const one = asOne && !mixed && tickets.length > 1
  const shared = distinct[0] ?? ''
  const missing = one ? (shared ? 0 : tickets.length) : tickets.filter((i) => !repoOf(i)).length
  const swap = (n: number) => {
    const next = [...tickets]
    ;[next[n - 1], next[n]] = [next[n], next[n - 1]]
    onReorder(next)
  }

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      // One session takes one place in the queue, so your limit stays as it is.
      if (!one) await window.api.setSettings({ maxParallel: parallel ? Math.min(20, Math.max(2, atOnce || 2)) : 1 })
      const chosen = model || settings?.agentModels[agent]
      const task = (i: Ticket, repo: string, title: string) => ({ repo, agent, ...(chosen && { model: chosen }), title: title.slice(0, 120), prompt: title.slice(0, 120), ticket: i.identifier, startTicket: move })
      const [first, ...more] = tickets
      await window.api.queueAdd(
        one
          ? [{ ...task(first, shared, `${first.identifier} +${more.length}: ${first.title}`), moreTickets: more.map((i) => i.identifier) }]
          : tickets.map((i) => task(i, repoOf(i), `${i.identifier} ${i.title}`))
      )
      tickets.forEach((i) => rememberTicketRepo(i, one ? shared : repoOf(i)))
      onQueued(one ? 1 : tickets.length)
    } catch (e) {
      setError(short(e))
      setBusy(false)
    }
  }

  return (
    <form className="queue-tickets" aria-label="Queue tickets" onSubmit={(e) => (e.preventDefault(), void submit())}>
      <h3>Queue {tickets.length} {tickets.length === 1 ? 'ticket' : 'tickets'}</h3>
      {tickets.length > 1 && (
        <fieldset className="queue-how">
          <legend className="sr-only">How to work on them</legend>
          <label className="check">
            <input type="radio" name="qt-how" checked={!one} onChange={() => setAsOne(false)} />
            Separate sessions <span className="optional">a branch and pull request each</span>
          </label>
          <label className="check">
            <input type="radio" name="qt-how" checked={one} disabled={mixed} onChange={() => setAsOne(true)} />
            One session, one by one <span className="optional">{mixed ? 'only for tickets of one project' : 'one branch and pull request'}</span>
          </label>
        </fieldset>
      )}
      {one && tickets.length > 5 && <div className="warn">Over five tickets makes a long conversation: it costs more and gets less sharp.</div>}
      <label htmlFor="qt-rest">Project {!one && <span className="optional">for tickets without one</span>}</label>
      <ProjectPicker
        id="qt-rest"
        value={one ? shared : rest}
        projects={projects}
        onChange={(r) => (one ? setOwn(Object.fromEntries(tickets.map((i) => [i.id, r]))) : setRest(r))}
        onProjects={loadProjects}
      />
      <ul>
        {tickets.map((i, n) => (
          <li key={i.id} className={one ? 'ordered' : ''}>
            <span className="mono">{i.identifier}</span>
            <span className="ticket-title">{i.title}</span>
            {one ? (
              <button type="button" className="icon-button" aria-label={`Move ${i.identifier} up`} disabled={n === 0} onClick={() => swap(n)}>↑</button>
            ) : (
              <select aria-label={`Project for ${i.identifier}`} value={repoOf(i)} onChange={(e) => setOwn((o) => ({ ...o, [i.id]: e.target.value }))}>
                <option value="">Choose a project</option>
                {projects.map((p) => <option key={p.path} value={p.path}>{p.name}</option>)}
              </select>
            )}
            <button type="button" className="icon-button" aria-label={`Remove ${i.identifier}`} onClick={() => onRemove(i)}>×</button>
          </li>
        ))}
      </ul>
      <label htmlFor="qt-agent">Agent</label>
      <div className="row">
        <select id="qt-agent" value={agent} onChange={(e) => (setAgent(e.target.value as AgentId), setModel(''))}>
          {AGENT_IDS.map((a) => <option key={a} value={a}>{AGENTS[a].label}</option>)}
        </select>
        <ModelPicker agent={agent} value={model} fallback={settings?.agentModels[agent]} onChange={setModel} />
      </div>
      {!one && (
      <label className="check">
        <input type="checkbox" checked={parallel} onChange={(e) => setParallel(e.target.checked)} />
        Run in parallel <span className="optional">several tickets at the same time</span>
      </label>
      )}
      {!one && parallel && <input type="number" min={2} max={20} aria-label="At once" value={atOnce} onChange={(e) => setAtOnce(Number(e.target.value))} />}
      {linear && (
        <label className="check">
          <input type="checkbox" checked={move} onChange={(e) => (setMove(e.target.checked), localStorage.setItem('agentdeck.startTicket', String(e.target.checked)))} />
          Move to In Progress <span className="optional">when the session starts</span>
        </label>
      )}
      {error && <div className="warn" role="alert">{error}</div>}
      <div className="row end">
        <button type="button" onClick={onCancel}>Back</button>
        <button type="submit" className="primary" disabled={busy || !!missing}>{missing ? `${missing} need a project` : 'Queue them'}</button>
      </div>
    </form>
  )
}
