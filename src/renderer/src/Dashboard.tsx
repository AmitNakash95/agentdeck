import { Icon, type IconName } from './Icon'
import { useEffect, useMemo, useState } from 'react'
import { AGENTS, needsYou, sessionState, type Insights, type Presence, type Session, type TeamsView } from '../../shared/types'

/**
 * The overview: only what you would act on. What is waiting for you, what changed and needs review, who is on which
 * project right now (and where people overlap), and what the team learned lately.
 */
export function Dashboard({
  sessions,
  teammates,
  teams,
  onOpen,
  onTools
}: {
  sessions: Session[]
  teammates: Presence[]
  teams: TeamsView | null
  onOpen: (id: string) => void
  onTools?: () => void
}) {
  const [insights, setInsights] = useState<Insights | null>(null)
  const [now, setNow] = useState(Date.now())
  const [ideas, setIdeas] = useState(0)
  useEffect(() => {
    const load = () => (void window.api.insights().then(setInsights), void window.api.tools().then((v) => setIdeas(v.suggestions.length)))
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
  const board = useMemo(() => buildBoard(sessions, teammates, insights, teamName), [sessions, teammates, insights, teams])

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

      {ideas > 0 && onTools && (
        <button className="tools-line" onClick={onTools}>
          <Icon name="wand" size={15} className="accent" />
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

      <div className="dash-grid">
        <div className="dash-col">
          <Panel icon="clock" title="Needs you" note="Sessions waiting for input, longest first">
            {waiting.length === 0 && <Empty>Nothing is waiting. Your agents are busy or done.</Empty>}
            {waiting.map((s) => (
              <button key={s.id} className="row-item" onClick={() => onOpen(s.id)}>
                <span className="dot waiting" />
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
                      onClick={() => e.mine && onOpen(e.id)}
                      disabled={!e.mine}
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

          <Panel icon="bulb" title="Recently learned" note="Lessons every new session on these projects starts with">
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

function Tile({ value, label, hint, tone }: { value: number; label: string; hint: React.ReactNode; tone: string }) {
  return (
    <div className={`tile ${tone}`}>
      <span className="tile-value">{value}</span>
      <span className="tile-label">{label}</span>
      <span className="tile-hint">{hint}</span>
    </div>
  )
}

function Panel({ title, note, icon, children }: { title: string; note: string; icon: IconName; children: React.ReactNode }) {
  return (
    <section className="panel">
      <header>
        <h2>
          <Icon name={icon} size={15} />
          {title}
        </h2>
        <span className="muted">{note}</span>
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
}

/** Live sessions grouped by team and project; projects with the most people first. */
function buildBoard(sessions: Session[], teammates: Presence[], insights: Insights | null, teamName: (id?: string) => string) {
  const map = new Map<string, { key: string; name: string; team: string; entries: BoardEntry[]; repo: string; teamId: string }>()
  const at = (teamId: string | undefined, repo: string) => {
    const key = `${teamId ?? 'personal'}:${repo}`
    if (!map.has(key)) map.set(key, { key, name: project(repo), team: teamName(teamId), entries: [], repo, teamId: teamId ?? 'personal' })
    return map.get(key)!
  }
  for (const s of sessions) if (s.status !== 'exited') at(s.teamId, s.repoKey).entries.push({ id: s.id, who: 'You', title: s.title, status: s.status, mine: true, remote: false })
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
