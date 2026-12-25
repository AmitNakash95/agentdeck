import { useDialog } from './dialog'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ticketsOf, type Ticket, type TicketHolder, type TicketScope, type Session } from '../../shared/types'
import { Icon } from './Icon'
import { QueueTickets } from './QueueTickets'
import { arrange, NO_FILTERS, NO_PROJECT, PRIORITY, STATUSES, type TicketFilters, type TicketGroup, type TicketSort, type TicketSource } from './tickets'

const short = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const SCOPES = [['mine', 'Assigned to me', 'person'], ['unassigned', 'Unassigned', 'unassigned'], ['all', 'Everyone', 'users']] as const
const SORTS: [TicketSort, string][] = [['updated', 'Recently updated'], ['priority', 'Priority'], ['status', 'Status'], ['created', 'Newest'], ['identifier', 'Ticket number']]
const GROUPS: [TicketGroup, string][] = [['', 'No grouping'], ['status', 'By status'], ['project', 'By project']]
const VIEW = 'agentdeck.tickets'
const SOURCE = 'agentdeck.ticketSource'
const SOURCE_NAME: Record<TicketSource, string> = { linear: 'Linear', github: 'GitHub' }

/** The filters you left it with; the search starts empty. */
function savedView(source: TicketSource): { scope: TicketScope; filters: TicketFilters } {
  try {
    const v = JSON.parse(localStorage.getItem(`${VIEW}.${source}`) ?? '{}') as { scope?: TicketScope; filters?: Partial<TicketFilters> }
    return { scope: v.scope ?? 'mine', filters: { ...NO_FILTERS, ...v.filters, query: '' } }
  } catch {
    return { scope: 'mine', filters: NO_FILTERS }
  }
}

// The repository's owner is already in the filters; the row needs only its name.
const shortId = (i: Ticket) => i.identifier.slice(i.identifier.indexOf('/') + 1)
const ago = (iso: string) => {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)
  return Number.isNaN(days) ? '' : days < 1 ? 'today' : days < 30 ? `${days}d ago` : `${Math.floor(days / 30)}mo ago`
}

/** Open Linear tickets and GitHub issues: filter, search, sort, read one and start a session on it. */
export function TicketBrowser({ sources, sessions, onStart, onOpenSession, onClose, onConnect }: {
  /** The ones you have connected (at least one). */
  sources: TicketSource[]
  sessions: Session[]
  onStart: (i: Ticket) => void
  onOpenSession: (id: string) => void
  onClose: () => void
  /** Opens Settings where trackers are connected. */
  onConnect: () => void
}) {
  const [source, setSource] = useState<TicketSource>(() => {
    const last = localStorage.getItem(SOURCE) as TicketSource
    return sources.includes(last) ? last : sources[0]
  })
  const [view, setView] = useState(() => savedView(source))
  const [issues, setIssues] = useState<Ticket[] | null>(null)
  const [more, setMore] = useState(false)
  const [found, setFound] = useState<Ticket[]>([])
  const [selected, setSelected] = useState('')
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  // Teammates who already have a ticket: shown, not enforced.
  const [held, setHeld] = useState<TicketHolder[]>([])
  useEffect(() => {
    let stale = false
    void window.api.ticketHolders?.().then((h) => !stale && setHeld(h ?? []), () => {})
    return () => void (stale = true)
  }, [reload])
  const [picked, setPicked] = useState<Ticket[]>([])
  const [queueing, setQueueing] = useState(false)
  const [queued, setQueued] = useState<string[]>([])
  const [done, setDone] = useState('')
  const asked = useRef(0)
  const list = useRef<HTMLDivElement>(null)
  const { scope, filters } = view
  const set = (patch: Partial<TicketFilters>) => setView((v) => ({ ...v, filters: { ...v.filters, ...patch } }))

  useEffect(() => localStorage.setItem(`${VIEW}.${source}`, JSON.stringify({ scope, filters: { ...filters, query: '' } })), [scope, filters])
  // Each source keeps its own filters: projects and statuses differ between them.
  const change = (next: TicketSource) => {
    localStorage.setItem(SOURCE, next)
    setSource(next)
    setView(savedView(next))
    setSelected('')
  }
  useEffect(() => {
    const n = ++asked.current
    setIssues(null)
    setError('')
    void (source === 'github' ? window.api.githubIssues(scope) : window.api.linearList(scope)).then(
      (r) => n === asked.current && (setIssues(r.issues), setMore(r.more)),
      (e) => n === asked.current && (setIssues([]), setError(short(e)))
    )
  }, [source, scope, reload])

  const loadQueued = () => void window.api.queue().then((q) => setQueued((q?.tasks ?? []).filter((t) => t.status !== 'done' && t.status !== 'failed').flatMap((t) => (t.ticket ? [t.ticket, ...(t.moreTickets ?? [])] : []))), () => {})
  useEffect(loadQueued, [])

  // The loaded tickets answer as you type. Linear is asked too, for closed, older or other people's tickets.
  const query = filters.query.trim()
  useEffect(() => {
    setFound([])
    if (query.length < 3) return
    let stale = false
    const t = setTimeout(() => void (source === 'github' ? window.api.githubSearchIssues(query) : window.api.linearSearch(query)).then((r) => !stale && setFound(r ?? []), () => {}), 400)
    return () => ((stale = true), clearTimeout(t))
  }, [source, query])

  const groups = arrange(issues ?? [], filters)
  const shown = groups.flatMap((g) => g.issues)
  const elsewhere = found.filter((f) => !shown.some((i) => i.id === f.id))
  const all = [...shown, ...elsewhere]
  const current = all.find((i) => i.id === selected) ?? all[0]
  const sessionFor = (i: Ticket) => sessions.find((s) => ticketsOf(s).some((t) => t.identifier === i.identifier))
  const holderOf = (i: Ticket) => held.filter((h) => h.ticket === i.identifier).map((h) => h.user).join(', ')
  const claimOf = (i: Ticket) => held.find((h) => h.ticket === i.identifier && h.releaseIn)
  const release = (i: Ticket) => void window.api.releaseTicket(claimOf(i)!.releaseIn!, i.identifier).then(() => setReload((n) => n + 1), () => {})

  // A ticket that already has a session, or waits in the queue, is not queued twice.
  const taken = (i: Ticket) => !!sessionFor(i) || queued.includes(i.identifier)
  const isPicked = (i: Ticket) => picked.some((p) => p.id === i.id)
  const toggle = (i: Ticket) => {
    if (taken(i)) return
    setDone('')
    setPicked((p) => (p.some((x) => x.id === i.id) ? p.filter((x) => x.id !== i.id) : [...p, i]))
  }
  const move = (by: number) => {
    const next = all[Math.min(all.length - 1, Math.max(0, all.findIndex((i) => i.id === current?.id) + by))]
    if (!next) return
    setSelected(next.id)
    list.current?.querySelector(`[data-id="${CSS.escape(next.id)}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }
  const start = (i: Ticket) => {
    const s = sessionFor(i)
    if (s) onOpenSession(s.id)
    else onStart(i)
  }
  const dialog = useDialog()
  const keys = (e: React.KeyboardEvent) => {
    // Kept here: it may be open above the New session dialog.
    if (e.key === 'Escape') return void (e.stopPropagation(), onClose())
    if (e.target instanceof HTMLSelectElement || (e.target as Element).closest('.queue-tickets')) return
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) return void (e.preventDefault(), picked.length && setQueueing(true))
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') return void (e.preventDefault(), move(e.key === 'ArrowDown' ? 1 : -1))
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) return void (e.preventDefault(), current && start(current))
  }

  const projects = [...new Set((issues ?? []).map((i) => i.project || NO_PROJECT))].sort()
  const teams = [...new Set((issues ?? []).map((i) => i.team))].sort()
  const filtered = !!(filters.query || filters.statuses.length || filters.project || filters.team || filters.priority || filters.label)
  const labels = [...new Set((issues ?? []).flatMap((i) => i.labels ?? []))].sort()
  const projectWord = source === 'github' ? 'repositories' : 'projects'
  const pick = (label: string, value: string, any: string, options: [string, string][], change: (v: string) => void) => (
    <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
      <option value="">{any}</option>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      {value && !options.some(([v]) => v === value) && <option value={value}>{value}</option>}
    </select>
  )
  const row = (i: Ticket) => (
    <div key={i.id} className="ticket-line">
    <input type="checkbox" aria-label={`Select ${i.identifier}`} checked={isPicked(i)} disabled={taken(i)} onChange={() => toggle(i)} />
    <button data-id={i.id} type="button" role="option" aria-selected={i.id === current?.id} className="ticket-row" onClick={(e) => (e.metaKey || e.ctrlKey ? toggle(i) : setSelected(i.id))} onDoubleClick={() => start(i)}>
      <span className={`ticket-state ${i.stateType}`} title={i.state} />
      <span className="mono">{shortId(i)}</span>
      <span className="ticket-title">{i.title}</span>
      {sessionFor(i) && <span className="badge">Session</span>}
      {holderOf(i) && <span className="badge held">{holderOf(i)} is on it</span>}
      {!sessionFor(i) && queued.includes(i.identifier) && <span className="badge">Queued</span>}
      {i.priority > 0 && <span className={`ticket-priority p${i.priority}`}>{PRIORITY[i.priority]}</span>}
      {scope !== 'mine' && i.assignee && <span className="queue-meta">{i.mine ? 'You' : i.assignee}</span>}
    </button>
    </div>
  )

  return createPortal(
    // A portal's events still reach the dialog that opened it, so none may pass.
    <div className="modal-bg" onClick={(e) => (e.stopPropagation(), onClose())}>
      <div ref={dialog} className="modal ticket-browser" role="dialog" aria-modal="true" aria-label="Tickets" onClick={(e) => e.stopPropagation()} onKeyDown={keys}>
        <div className="ticket-head">
          <h2>Tickets</h2>
          {sources.length > 1 && (
            <div className="tabs" role="group" aria-label="From">
              {sources.map((id) => (
                <button key={id} type="button" className={source === id ? 'on' : ''} aria-pressed={source === id} onClick={() => change(id)}><Icon name={id === 'linear' ? 'ticket' : 'issue'} size={14} />{SOURCE_NAME[id]}</button>
              ))}
            </div>
          )}
          <div className="tabs" role="group" aria-label="Whose tickets">
            {SCOPES.map(([id, label, icon]) => (
              <button key={id} type="button" className={scope === id ? 'on' : ''} aria-pressed={scope === id} onClick={() => setView((v) => ({ ...v, scope: id }))}><Icon name={icon} size={14} />{label}</button>
            ))}
          </div>
          <button type="button" className="icon-button" aria-label="Refresh" title={`Load again from ${SOURCE_NAME[source]}`} disabled={!issues} onClick={() => setReload((n) => n + 1)}><Icon name="refresh" size={14} /></button>
          <button type="button" onClick={onClose}>Close</button>
        </div>
        {!sources.includes('linear') && (
          <div className="ticket-connect" role="status">
            <Icon name="link" size={15} />
            <span>Linear is not connected, so its tickets are not listed here.</span>
            <button type="button" onClick={onConnect}>Connect Linear</button>
          </div>
        )}
        <div className="ticket-filters">
          <input type="search" aria-label="Search tickets" placeholder={source === 'github' ? 'Search issues' : 'Search words or ENG-123'} value={filters.query} autoFocus spellCheck={false} onChange={(e) => set({ query: e.target.value })} />
          <div className="chips" role="group" aria-label="Status">
            {STATUSES.filter(([type]) => source === 'linear' || type === 'started' || type === 'unstarted').map(([type, label]) => {
              const on = filters.statuses.includes(type)
              return (
                <button key={type} type="button" aria-pressed={on} className={on ? 'on' : ''} onClick={() => set({ statuses: on ? filters.statuses.filter((s) => s !== type) : [...filters.statuses, type] })}>
                  <span className={`ticket-state ${type}`} />{label}
                </button>
              )
            })}
          </div>
          {pick(source === 'github' ? 'Repository' : 'Project', filters.project, `All ${projectWord}`, projects.map((p) => [p, p]), (project) => set({ project }))}
          {pick(source === 'github' ? 'Owner' : 'Team', filters.team, source === 'github' ? 'All owners' : 'All teams', teams.map((t) => [t, t]), (team) => set({ team }))}
          {pick('Priority', filters.priority, 'Any priority', [1, 2, 3, 4, 0].map((p) => [String(p), PRIORITY[p]]), (priority) => set({ priority }))}
          {labels.length > 0 && pick('Label', filters.label, 'Any label', labels.map((l) => [l, l]), (label) => set({ label }))}
          <select aria-label="Sort by" value={filters.sort} onChange={(e) => set({ sort: e.target.value as TicketSort })}>
            {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select aria-label="Group by" value={filters.group} onChange={(e) => set({ group: e.target.value as TicketGroup })}>
            {GROUPS.map(([v, l]) => <option key={v} value={v}>{v === 'project' && source === 'github' ? 'By repository' : l}</option>)}
          </select>
          {filtered && <button type="button" className="link" onClick={() => set({ ...NO_FILTERS, sort: filters.sort, group: filters.group })}>Clear filters</button>}
        </div>
        {error && <div className="warn" role="alert">{error}</div>}
        <div className="ticket-panes">
          <div className="ticket-list" role="listbox" aria-label="Tickets" ref={list}>
            {!issues && <div className="muted ticket-note">Loading tickets…</div>}
            {groups.map((g) => (
              <div key={g.name} role="group" aria-label={g.name || 'Tickets'}>
                {g.name && <h3>{g.name} <span className="queue-meta">{g.issues.length}</span></h3>}
                {g.issues.map(row)}
              </div>
            ))}
            {issues && !shown.length && !error && <div className="muted ticket-note">{filtered ? 'No open ticket here matches.' : 'No open tickets.'}</div>}
            {elsewhere.length > 0 && (
              <div role="group" aria-label="Found by searching">
                <h3>Also found on {SOURCE_NAME[source]}</h3>
                {elsewhere.map(row)}
              </div>
            )}
          </div>
          <div className="ticket-detail">
            {queueing && picked.length ? (
              <QueueTickets
                tickets={picked}
                onRemove={toggle}
                onReorder={setPicked}
                onCancel={() => setQueueing(false)}
                onQueued={(n) => (setQueueing(false), setPicked([]), setDone(`${n} queued. Follow them in the task queue.`), loadQueued())}
              />
            ) : current ? (
              <>
                <div className="muted small"><span className="mono">{current.identifier}</span> · {current.state}{current.updatedAt && ` · updated ${ago(current.updatedAt)}`}</div>
                <h3>{current.title}</h3>
                {holderOf(current) && (
                  <div className="warn" role="status">
                    {holderOf(current)} is already on this ticket. Check with them before you start.
                    {claimOf(current) && ' '}
                    {claimOf(current) && (
                      <button type="button" className="link" title="Frees the ticket. A session of theirs that is still running claims it again." onClick={() => release(current)}>Release claim</button>
                    )}
                  </div>
                )}
                <div className="muted small">{[current.team, current.project, current.priority ? `${PRIORITY[current.priority]} priority` : '', current.mine ? 'Assigned to you' : current.assignee || 'Unassigned'].filter(Boolean).join(' · ')}</div>
                <pre>{current.description.trim() || 'No description.'}</pre>
                <div className="row end">
                  {current.url && <a href={current.url} target="_blank" rel="noreferrer">Open {source === 'github' ? 'on GitHub' : 'in Linear'}</a>}
                  <button type="button" className="primary" onClick={() => start(current)}>{sessionFor(current) ? 'Open its session' : 'Start session'}</button>
                </div>
              </>
            ) : (
              <div className="muted ticket-note">Pick a ticket to read it here.</div>
            )}
          </div>
        </div>
        {(picked.length > 0 || done) && (
          <div className="row ticket-picked" role="status">
            {done || `${picked.length} selected`}
            {picked.length > 0 && !queueing && (
              <>
                <button type="button" className="link" onClick={() => setPicked([])}>Clear selection</button>
                <button type="button" className="primary" onClick={() => setQueueing(true)}>Queue {picked.length} {picked.length === 1 ? 'session' : 'sessions'}</button>
              </>
            )}
          </div>
        )}
        <div className="muted small">
          {shown.length} of {issues?.length ?? 0} shown{more && ' · only the most recently updated are loaded; search finds the rest'} · ↑↓ to move, Enter to start · tick or ⌘/Ctrl-click to pick several
        </div>
      </div>
    </div>,
    document.body
  )
}
