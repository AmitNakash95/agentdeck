import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AGENTS, type AgentId, type DiffResult, type Presence, type Session, type TeamConfig, type TeamStatus } from '../../shared/types'
import { disposeTerminal, getTerminal } from './terminals'

const RECENT_KEY = 'agentdeck.recentRepos'
const recentRepos = (): string[] => JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
const rememberRepo = (repo: string) =>
  localStorage.setItem(RECENT_KEY, JSON.stringify([repo, ...recentRepos().filter((r) => r !== repo)].slice(0, 8)))
const repoName = (path: string) => path.split('/').pop() ?? path
const PLACEHOLDER: Record<TeamConfig['backend'], string> = {
  local: '',
  selfhosted: 'http://agentdeck.office.lan:8787',
  gcp: 'https://agentdeck-xxxxxxxxxx-ew.a.run.app',
  aws: 'https://dxxxxxxxxxxxxx.cloudfront.net',
  cloud: 'https://xyzcompany.supabase.co'
}
const BACKEND_LABEL: Record<TeamConfig['backend'], string> = {
  local: 'Local only',
  selfhosted: 'Team server',
  gcp: 'Google Cloud',
  aws: 'AWS',
  cloud: 'Supabase'
}

export function App() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [showNew, setShowNew] = useState(false)
  const [showTeam, setShowTeam] = useState(false)
  const [teamStatus, setTeamStatus] = useState<TeamStatus | null>(null)
  const [teammates, setTeammates] = useState<Presence[]>([])

  // Team status and teammates' sessions, refreshed every 10 seconds.
  useEffect(() => {
    const load = () => {
      void window.api.teamStatus().then(setTeamStatus)
      void window.api.teamPresence().then(setTeammates)
    }
    load()
    const t = setInterval(load, 10_000)
    return () => clearInterval(t)
  }, [showTeam])

  useEffect(() => {
    void window.api.listSessions().then((list) => {
      setSessions(list)
      setActiveId((cur) => cur ?? list[0]?.id ?? null)
    })
    return window.api.onSessions(setSessions)
  }, [])

  // Cmd+N new session, Cmd+1..9 jump to a session.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return
      if (e.key === 'n') {
        e.preventDefault()
        setShowNew(true)
      } else if (/^[1-9]$/.test(e.key)) {
        const s = sessions[Number(e.key) - 1]
        if (s) setActiveId(s.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sessions])

  const byRepo = useMemo(() => {
    const groups = new Map<string, Session[]>()
    for (const s of sessions) groups.set(s.repo, [...(groups.get(s.repo) ?? []), s])
    return [...groups.entries()]
  }, [sessions])

  const active = sessions.find((s) => s.id === activeId) ?? sessions[0] ?? null
  useEffect(() => {
    if (active && active.id !== activeId) setActiveId(active.id)
  }, [active, activeId])
  const waiting = sessions.filter((s) => s.status === 'waiting').length

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          AgentDeck
          {waiting > 0 && <span className="badge" title="Sessions waiting for you">{waiting}</span>}
        </div>
        <button className="primary" onClick={() => setShowNew(true)}>
          + New session <kbd>⌘N</kbd>
        </button>
        {byRepo.map(([repo, list]) => (
          <div key={repo} className="group">
            <div className="group-title" title={repo}>{repoName(repo)}</div>
            {list.map((s) => (
              <button
                key={s.id}
                className={`session ${s.id === activeId ? 'active' : ''}`}
                onClick={() => setActiveId(s.id)}
              >
                <span className={`dot ${s.status}`} title={s.status} />
                <span className="session-title">{s.title}</span>
                <span className="agent">{AGENTS[s.agent].label}</span>
              </button>
            ))}
          </div>
        ))}
        {sessions.length === 0 && <p className="muted">No sessions yet.</p>}
        {teammates.length > 0 && (
          <div className="group">
            <div className="group-title">Team</div>
            {teammates.map((p) => (
              <div key={p.id} className="session teammate" title={`${p.repo} · ${p.branch} · ${p.machine}`}>
                <span className={`dot ${p.status}`} />
                <span className="session-title">{p.title}</span>
                <span className="agent">{p.user}</span>
              </div>
            ))}
          </div>
        )}
        <div className="spacer" />
        <button className="team-status" onClick={() => setShowTeam(true)} title={teamStatus?.error ?? 'Team settings'}>
          <span className={`dot ${teamStatus?.ok === false ? 'exited' : 'running'}`} />
          {teamStatus ? BACKEND_LABEL[teamStatus.backend] : 'Team'}
          {teamStatus?.ok === false && <span className="warn"> · offline</span>}
          {!!teamStatus?.pending && <span className="muted"> · {teamStatus.pending} to upload</span>}
        </button>
      </aside>
      <main className="main">
        {active ? (
          <SessionView
            key={active.id}
            session={active}
            onArchived={() => {
              disposeTerminal(active.id)
              setActiveId(sessions.find((s) => s.id !== active.id)?.id ?? null)
            }}
          />
        ) : (
          <div className="empty">
            <h1>Run many coding agents side by side</h1>
            <p>Each session gets its own git worktree and branch, so agents never step on each other.</p>
            <button className="primary" onClick={() => setShowNew(true)}>Start a session</button>
          </div>
        )}
      </main>
      {showTeam && <TeamSettings onClose={() => setShowTeam(false)} />}
      {showNew && (
        <NewSession
          onClose={() => setShowNew(false)}
          onCreated={(s) => {
            setShowNew(false)
            setActiveId(s.id)
          }}
        />
      )}
    </div>
  )
}

function SessionView({ session, onArchived }: { session: Session; onArchived: () => void }) {
  const [tab, setTab] = useState<'terminal' | 'changes'>('terminal')
  const [error, setError] = useState('')
  const run = (p: Promise<unknown>) => p.catch((e: Error) => setError(e.message))

  const saveLearning = () => {
    const text = prompt('What should future sessions on this repo know?')
    if (text?.trim()) void run(window.api.addLearning(session.id, text))
  }
  const archive = () => {
    const deleteBranch = confirm(
      `Archive "${session.title}"?\n\nThe worktree is removed. OK also deletes branch ${session.branch}; Cancel keeps the branch.`
    )
    void run(window.api.archive(session.id, deleteBranch).then(onArchived))
  }

  return (
    <div className="session-view">
      <header className="toolbar">
        <div className="title-block">
          <div className="title">{session.title}</div>
          <div className="muted mono">
            {session.branch} ← {session.baseBranch} · {AGENTS[session.agent].label} · {session.status}
            {session.exitCode !== undefined && ` (${session.exitCode})`}
          </div>
        </div>
        <div className="tabs">
          <button className={tab === 'terminal' ? 'on' : ''} onClick={() => setTab('terminal')}>Terminal</button>
          <button className={tab === 'changes' ? 'on' : ''} onClick={() => setTab('changes')}>Changes</button>
        </div>
        <div className="actions">
          <button onClick={() => void run(window.api.restart(session.id))}>
            {session.status === 'exited' ? 'Resume' : 'Restart'}
          </button>
          <button onClick={() => void run(window.api.openInEditor(session.id))}>Open folder</button>
          <button onClick={saveLearning}>Save learning</button>
          <button className="danger" onClick={archive}>Archive</button>
        </div>
      </header>
      {error && <div className="error" onClick={() => setError('')}>{error}</div>}
      <TerminalPane id={session.id} visible={tab === 'terminal'} />
      {tab === 'changes' && <Changes session={session} onError={setError} />}
    </div>
  )
}

function TerminalPane({ id, visible }: { id: string; visible: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const { el, fit, term } = getTerminal(id)
    host.current!.appendChild(el)
    const refit = () => {
      if (host.current?.offsetParent) fit.fit()
    }
    const ro = new ResizeObserver(refit)
    ro.observe(host.current!)
    refit()
    term.focus()
    return () => {
      ro.disconnect()
      el.remove()
    }
  }, [id])
  useEffect(() => {
    if (visible) {
      const { fit, term } = getTerminal(id)
      requestAnimationFrame(() => {
        fit.fit()
        term.focus()
      })
    }
  }, [visible, id])
  return <div ref={host} className="term-host" style={{ display: visible ? 'block' : 'none' }} />
}

function Changes({ session, onError }: { session: Session; onError: (m: string) => void }) {
  const [diff, setDiff] = useState<DiffResult | null>(null)
  const [message, setMessage] = useState('')
  const [note, setNote] = useState('')
  const load = () => void window.api.diff(session.id).then(setDiff).catch((e: Error) => onError(e.message))
  useEffect(load, [session.id])

  const commit = () =>
    void window.api
      .commit(session.id, message)
      .then((c) => {
        setNote(`Committed ${c}`)
        setMessage('')
        load()
      })
      .catch((e: Error) => onError(e.message))

  return (
    <div className="changes">
      <div className="commit-bar">
        <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Commit message" />
        <button className="primary" disabled={!message.trim()} onClick={commit}>Commit all</button>
        <button onClick={load}>Refresh</button>
        {note && <span className="muted">{note}</span>}
      </div>
      {!diff ? (
        <p className="muted pad">Loading…</p>
      ) : !diff.patch ? (
        <p className="muted pad">No changes since {session.baseBranch}.</p>
      ) : (
        <>
          <pre className="stat">{diff.stat}</pre>
          <pre className="patch">
            {diff.patch.split('\n').map((line, i) => (
              <div key={i} className={lineClass(line)}>{line || ' '}</div>
            ))}
          </pre>
        </>
      )}
    </div>
  )
}

function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')) return 'file'
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'del'
  return ''
}

function NewSession({ onClose, onCreated }: { onClose: () => void; onCreated: (s: Session) => void }) {
  const [repo, setRepo] = useState(recentRepos()[0] ?? '')
  const [branches, setBranches] = useState<string[]>([])
  const [base, setBase] = useState('')
  const [agent, setAgent] = useState<AgentId>((localStorage.getItem('agentdeck.agent') as AgentId) ?? 'claude')
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [installed, setInstalled] = useState<Record<AgentId, string | null> | null>(null)

  useEffect(() => {
    void window.api.agents().then((a) => {
      setInstalled(a)
      // Default to an agent that is actually installed.
      setAgent((cur) => (a[cur] ? cur : (Object.keys(a) as AgentId[]).find((id) => a[id]) ?? cur))
    })
  }, [])

  useEffect(() => {
    if (!repo) return
    window.api
      .listBranches(repo)
      .then((b) => {
        setBranches(b)
        setBase((cur) => (b.includes(cur) ? cur : b.includes('main') ? 'main' : b[0] ?? ''))
        setError('')
      })
      .catch(() => setError('Not a git repository'))
  }, [repo])

  const submit = async () => {
    setBusy(true)
    try {
      const s = await window.api.createSession({ repo, agent, title: title.trim() || 'session', baseBranch: base })
      rememberRepo(repo)
      localStorage.setItem('agentdeck.agent', agent)
      onCreated(s)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="modal-bg" onClick={onClose}>
      <form
        className="modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <h2>New session</h2>
        <label>Repository</label>
        <div className="row">
          <select value={repo} onChange={(e) => setRepo(e.target.value)}>
            {!repo && <option value="">Choose…</option>}
            {[...new Set([repo, ...recentRepos()].filter(Boolean))].map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
          <button type="button" onClick={() => void window.api.pickRepo().then((r) => r && setRepo(r))}>Browse…</button>
        </div>
        <label>Branch from</label>
        <select value={base} onChange={(e) => setBase(e.target.value)}>
          {branches.map((b) => <option key={b}>{b}</option>)}
        </select>
        <label>Agent</label>
        <div className="row">
          {(Object.keys(AGENTS) as AgentId[]).map((a) => (
            <button
              type="button"
              key={a}
              className={agent === a ? 'on' : ''}
              disabled={installed !== null && !installed[a]}
              title={installed?.[a] ?? `${AGENTS[a].label} is not installed`}
              onClick={() => setAgent(a)}
            >
              {AGENTS[a].label}
              {installed !== null && !installed[a] && <span className="muted"> · not installed</span>}
            </button>
          ))}
        </div>
        {installed?.[agent] && agent !== 'shell' && <div className="muted mono">{installed[agent]}</div>}
        <label>Task</label>
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Fix login redirect" />
        {error && <div className="error">{error}</div>}
        <div className="row end">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!repo || !base || busy || (installed !== null && !installed[agent])}>{busy ? 'Creating…' : 'Create'}</button>
        </div>
      </form>
    </div>
  )
}

function TeamSettings({ onClose }: { onClose: () => void }) {
  const [config, setConfig] = useState<TeamConfig | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => void window.api.getTeamConfig().then(setConfig), [])
  if (!config) return null
  const set = (patch: Partial<TeamConfig>) => setConfig({ ...config, ...patch })
  const remote = config.backend !== 'local'

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await window.api.setTeamConfig(config)
      onClose()
    } catch (e) {
      // Electron prefixes IPC errors with the channel name.
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      setBusy(false)
    }
  }

  return (
    <div className="modal-bg" onClick={onClose}>
      <form
        className="modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <h2>Team</h2>
        <p className="muted">
          Share learnings and see who is working on what. Code and worktrees stay on each machine and sync through git.
        </p>
        <label>Where team data lives</label>
        <div className="row">
          {(Object.keys(BACKEND_LABEL) as TeamConfig['backend'][]).map((b) => (
            <button type="button" key={b} className={config.backend === b ? 'on' : ''} onClick={() => set({ backend: b })}>
              {BACKEND_LABEL[b]}
            </button>
          ))}
        </div>
        <p className="muted small">
          {config.backend === 'local' && 'Everything stays on this computer. Nothing is shared.'}
          {config.backend === 'selfhosted' &&
            'Your own AgentDeck server (server/ in this repo, docker compose up) on an office machine or VM. Data never leaves your infrastructure.'}
          {config.backend === 'gcp' &&
            'The team server on Cloud Run with Cloud SQL, in your Google Cloud project. Deploy with deploy/gcp/deploy.sh <project-id>; it prints the URL and how to get the token.'}
          {config.backend === 'aws' &&
            'The team server on ECS Fargate with RDS, behind CloudFront, in your AWS account. Deploy with deploy/aws/deploy.sh [region]; it prints the URL and how to get the token.'}
          {config.backend === 'cloud' &&
            'A Supabase project (free tier works). Run supabase/schema.sql in its SQL editor first. Learnings and session titles are stored there.'}
        </p>
        <label>Your name</label>
        <input value={config.user} onChange={(e) => set({ user: e.target.value })} />
        {remote && (
          <>
            <label>{config.backend === 'cloud' ? 'Project URL' : 'Server URL'}</label>
            <input
              value={config.url ?? ''}
              onChange={(e) => set({ url: e.target.value })}
              placeholder={PLACEHOLDER[config.backend]}
            />
            <label>{config.backend === 'cloud' ? 'API key' : 'Team token'}</label>
            <input type="password" value={config.token ?? ''} onChange={(e) => set({ token: e.target.value })} />
          </>
        )}
        {error && <div className="error">{error}</div>}
        <div className="row end">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !config.user.trim() || (remote && (!config.url || !config.token))}>
            {busy ? 'Connecting…' : 'Test and save'}
          </button>
        </div>
      </form>
    </div>
  )
}
