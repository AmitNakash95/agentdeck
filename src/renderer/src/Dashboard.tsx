import { Queue } from './Queue'
import { Icon, type IconName } from './Icon'
import { useEffect, useMemo, useState } from 'react'
import { AtomicPanel } from './AtomicPanel'
import { AGENTS, needsYou, sessionState, type ActivityEvent, type AtomicChat, type Insights, type Presence, type Session, type TeamsView } from '../../shared/types'

/**
 * The overview: only what you would act on. What is waiting for you, what changed and needs review, who is on which
 * project right now (and where people overlap), and what the team learned lately.
 */
export function Dashboard({
  sessions,
  teammates,
  teams,
  onOpen,
  onTools,
  onReview
}: {
  sessions: Session[]
  teammates: Presence[]
  teams: TeamsView | null
  onOpen: (id: string) => void
  onTools?: () => void
  onReview?: () => void
}) {
  const [insights, setInsights] = useState<Insights | null>(null)
  const [now, setNow] = useState(Date.now())
  const [ideas, setIdeas] = useState(0)
  const [feed, setFeed] = useState<ActivityEvent[]>([])
  const [chats, setChats] = useState<AtomicChat[]>([])
  useEffect(() => {
    const load = () => (
      void window.api.insights().then(setInsights),
      void window.api.tools().then((v) => setIdeas(v.suggestions.length)),
      void window.api.activity().then(setFeed),
      void window.api.atomicChats().then(setChats)
    )
    load()
    const t = setInterval(() => (load(), setNow(Date.now())), 10_000)
    return () => clearInterval(t)
  }, [])

  const teamName = (id?: string) => teams?.teams.find((t) => t.id === (id ?? 'personal'))?.name ?? 'Personal'
  const waiting = sessions.filter(needsYou).sort((a, b) => (a.statusSince ?? 0) - (b.statusSince ?? 0))
  const running = sessions.filter((s) => s.status === 'running')
  const remote = teammates.filter((t) => t.machine.startsWith('remote'))
  const changes = insights?.changes ?? {}
  const review = sessions
    .filter((s) => changes[s.id] && (changes[s.id].commits || changes[s.id].files))
    .sort((a, b) => size(changes[b.id]) - size(changes[a.id]))
  const added = review.reduce((n, s) => n + changes[s.id].added, 0)
  const removed = review.reduce((n, s) => n + changes[s.id].removed, 0)
  const maxLines = Math.max(1, ...review.map((s) => changes[s.id].added + changes[s.id].removed))
  const board = useMemo(() => buildBoard(sessions, teammates, chats, insights, teamName), [sessions, teammates, chats, insights, teams])

  return (
    <div className="dash">
      <header className="dash-head">
        <div>
          <h1>Overview</h1>
          <p className="muted">
            {sessions.length} session{sessions.length === 1 ? '' : 's'} on this computer · {teammates.length} live in your teams
          </p>
        </div>
      </header>

      {!!insights?.suggested && (
        <div className="review-banner" role="status">
          <span>
            <strong>{insights.suggested}</strong> suggested lesson{insights.suggested === 1 ? '' : 's'} waiting for you. No session reads {insights.suggested === 1 ? 'it' : 'them'} until you approve.
          </span>
          <button className="primary" onClick={onReview}>
            Review
          </button>
        </div>
      )}

      {ideas > 0 && onTools && (
        <button className="tools-line" onClick={onTools}>
          <Icon name="tools" size={15} className="accent" />
          {ideas === 1 ? 'One idea' : `${ideas} ideas`} from work your agents keep repeating
          <span className="chev">›</span>
        </button>
      )}

      <section className="tiles">
        <Tile tone="amber" value={waiting.length} label="Needs you" hint={waiting[0] ? `longest ${ago(waiting[0].statusSince, now)}` : 'nothing blocked'} />
        <Tile tone="green" value={running.length} label="Working now" hint={`${sessions.length - running.length - waiting.length} done`} />
        <Tile tone="blue" value={teammates.length} label="Teammates live" hint={remote.length ? `${remote.length} remote agent${remote.length === 1 ? '' : 's'}` : 'people in AgentDeck'} />
        <Tile
          tone="neutral"
          value={review.length}
          label="To review"
          hint={review.length ? (
            <>
              <span className="plus">+{fmt(added)}</span> <span className="minus">−{fmt(removed)}</span> lines
            </>
          ) : 'no changes yet'}
        />
      </section>

      <Queue sessions={sessions} onOpen={onOpen} />

      <div className="dash-grid">
        <div className="dash-col">
          <Panel icon="clock" title="Needs you" note="Sessions waiting for input, longest first">
            {waiting.length === 0 && <Empty>Nothing is waiting. Your agents are busy or done.</Empty>}
            {waiting.map((s) => (
              <button key={s.id} className="row-item" onClick={() => onOpen(s.id)}>
                <span className="dot needs-you" />
                <span className="row-main">
                  <strong>{s.title}</strong>
                  <span className="muted">
                    {project(s.repoKey)} · {AGENTS[s.agent].label}
                  </span>
                </span>
                <span className="since">{ago(s.statusSince, now)}</span>
                <span className="chev">›</span>
              </button>
            ))}
          </Panel>

          <Panel icon="changes" title="Changes to review" note="Since each session branched, biggest first">
            {review.length === 0 && <Empty>No changes yet.</Empty>}
            {review.map((s) => {
              const c = changes[s.id]
              return (
                <button key={s.id} className="row-item change" onClick={() => onOpen(s.id)}>
                  <span className={`dot ${sessionState(s)}`} />
                  <span className="row-main">
                    <strong>{s.title}</strong>
                    <span className="muted">
                      {project(s.repoKey)} · {c.files} file{c.files === 1 ? '' : 's'}
                      {c.commits > 0 && ` · ${c.commits} commit${c.commits === 1 ? '' : 's'}`}
                      {c.uncommitted && <span className="pill">uncommitted</span>}
                    </span>
                  </span>
                  <span className="bar" title={`+${c.added} −${c.removed}`}>
                    <span className="bar-add" style={{ width: `${(c.added / maxLines) * 100}%` }} />
                    <span className="bar-del" style={{ width: `${(c.removed / maxLines) * 100}%` }} />
                  </span>
                  <span className="nums">
                    <span className="plus">+{fmt(c.added)}</span> <span className="minus">−{fmt(c.removed)}</span>
                  </span>
                </button>
              )
            })}
          </Panel>
        </div>

        <div className="dash-col">
          <Panel icon="users" title="Who is on what" note="Live, per project. Several people on one project may be doing the same work">
            {board.length === 0 && <Empty>No live sessions in your teams.</Empty>}
            {board.map((p) => (
              <div key={p.key} className={`project-card ${p.people.length > 1 ? 'busy' : ''}`}>
                <div className="project-top">
                  <strong>{p.name}</strong>
                  <span className="muted">{p.team}</span>
                  {p.lessons > 0 && <span className="muted"> · {p.lessons} lesson{p.lessons === 1 ? '' : 's'}</span>}
                  {p.people.length > 1 && <span className="overlap">{p.people.length} people</span>}
                </div>
                <div className="people">
                  {p.entries.map((e) => (
                    <button
                      key={e.id}
                      className={`person ${e.status} ${e.mine ? 'mine' : ''}`}
                      title={`${e.who}${e.remote ? ' (remote agent)' : ''}: ${e.title}`}
                      onClick={() => e.mine && !e.outside && onOpen(e.id)}
                      disabled={!e.mine || e.outside}
                    >
                      <span className="avatar" style={{ background: hue(e.who) }}>
                        {initials(e.who)}
                      </span>
                      <span className="person-text">
                        <span className="person-title">{e.title}</span>
                        <span className="muted">
                          {e.mine ? 'You' : e.who}
                          {e.remote && ' · remote'} · {e.status}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </Panel>

          {chats.length > 0 && <AtomicPanel chats={chats} onChange={setChats} hasTeam={!!teams?.teams.some((t) => t.id !== 'personal')} now={now} />}

          <Panel icon="bell" title="Team activity" note="Started and finished work, lessons, approved skills and tools, merged pull requests">
            {feed.length === 0 && <Empty>Nothing yet. What your team starts, finishes and shares shows up here as it happens.</Empty>}
            {feed.slice(0, 12).map((e) => (
              <div key={e.id} className={`feed-item ${e.kind}`}>
                <Icon name={FEED_ICON[e.kind]} size={13} className="muted-icon" />
                <span className="row-main">
                  <span>
                    <strong>{e.who}</strong> {FEED_VERB[e.kind]}
                    {e.project ? <span className="muted"> · {e.project}</span> : null}
                  </span>
                  <span className="muted feed-text">
                    {e.url ? (
                      <a href={e.url} target="_blank" rel="noreferrer">
                        {e.text}
                      </a>
                    ) : (
                      e.text
                    )}
                  </span>
                </span>
                <span className="since">{ago(Date.parse(e.at), now)}</span>
              </div>
            ))}
          </Panel>

          <Panel
            icon="bulb"
            title="Recently learned"
            note="Approved lessons every new session on these projects starts with"
            action={
              <button className="small" onClick={onReview}>
                Review and history
              </button>
            }
          >
            {!insights?.lessons.length && <Empty>No lessons yet. "Save learning" on a session adds one.</Empty>}
            {insights?.lessons.slice(0, 8).map((l) => (
              <div key={l.id} className="lesson">
                <span className="avatar small" style={{ background: hue(l.author) }}>
                  {initials(l.author)}
                </span>
                <div>
                  <p>{l.text}</p>
                  <span className="muted">
                    {l.author} · {project(l.repo)} · {ago(Date.parse(l.createdAt), now)}
                  </span>
                </div>
              </div>
            ))}
          </Panel>
        </div>
      </div>
    </div>
  )
}

const FEED_ICON: Record<ActivityEvent['kind'], IconName> = {
  started: 'play',
  finished: 'check',
  lesson: 'bulb',
  skill: 'book',
  tool: 'tools',
  pr: 'upload',
  merged: 'commit',
  resolved: 'check'
}
const FEED_VERB: Record<ActivityEvent['kind'], string> = {
  started: 'started',
  finished: 'finished',
  lesson: 'saved a lesson',
  skill: 'shared a skill',
  tool: 'shared a tool',
  pr: 'opened a pull request',
  merged: 'merged a pull request',
  resolved: 'resolved a session'
}

function Tile({ value, label, hint, tone }: { value: number; label: string; hint: React.ReactNode; tone: string }) {
  return (
    <div className={`tile ${tone}`}>
      <span className="tile-value">{value}</span>
      <span className="tile-label">{label}</span>
      <span className="tile-hint">{hint}</span>
    </div>
  )
}

function Panel({
  title,
  note,
  icon,
  action,
  children
}: {
  title: string
  note: string
  icon: IconName
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="panel">
      <header className={action ? 'has-action' : undefined}>
        <div className="panel-head">
          <h2>
            <Icon name={icon} size={15} />
            {title}
          </h2>
          <span className="muted">{note}</span>
        </div>
        {action}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  )
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="empty-note">{children}</p>

interface BoardEntry {
  id: string
  who: string
  title: string
  status: string
  mine: boolean
  remote: boolean
  /** Lives in another app: there is nothing to open here. */
  outside?: boolean
}

/** Live sessions grouped by team and project; projects with the most people first. */
function buildBoard(sessions: Session[], teammates: Presence[], chats: AtomicChat[], insights: Insights | null, teamName: (id?: string) => string) {
  const map = new Map<string, { key: string; name: string; team: string; entries: BoardEntry[]; repo: string; teamId: string }>()
  const at = (teamId: string | undefined, repo: string) => {
    const key = `${teamId ?? 'personal'}:${repo}`
    if (!map.has(key)) map.set(key, { key, name: project(repo), team: teamName(teamId), entries: [], repo, teamId: teamId ?? 'personal' })
    return map.get(key)!
  }
  for (const s of sessions) if (s.status !== 'exited') at(s.teamId, s.repoKey).entries.push({ id: s.id, who: 'You', title: s.title, status: s.status, mine: true, remote: false })
  for (const c of chats)
    if (c.repoKey && c.status !== 'exited') at(c.teamId, c.repoKey).entries.push({ id: `atomic-${c.id}`, who: 'You', title: c.title, status: c.status, mine: true, remote: false, outside: true })
  for (const t of teammates)
    at(t.teamId, t.repo).entries.push({ id: t.id, who: t.user, title: t.title, status: t.status, mine: false, remote: t.machine.startsWith('remote') })
  return [...map.values()]
    .map((p) => ({
      ...p,
      people: [...new Set(p.entries.map((e) => e.who))],
      lessons: insights?.lessons.filter((l) => l.repo === p.repo && l.teamId === p.teamId).length ?? 0
    }))
    .sort((a, b) => b.people.length - a.people.length || b.entries.length - a.entries.length)
}

const size = (c: { added: number; removed: number; files: number }) => c.added + c.removed + c.files
const project = (repoKey: string) => repoKey.split('/').pop() ?? repoKey
const fmt = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
const initials = (name: string) =>
  name
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?'
/** A stable, readable color per person. */
const hue = (name: string) => {
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360
  return `hsl(${h} 45% 38%)`
}
function ago(t: number | undefined, now: number): string {
  if (!t) return ''
  const m = Math.max(0, Math.round((now - t) / 60_000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h`
  return `${Math.round(h / 24)} d`
}
