import { ReviewBadge, useReviewCount } from './Review'
import { NextStep, PrChip } from './Branch'
import { NewLessons } from './NewLessons'
import { Changes } from './Changes'
import { Chat } from './Chat'
import type { Prefill } from './AddTasks'
import { ProjectPicker } from './ProjectPicker'
import { Resizer, useSidebarWidth } from './Resizer'
import { Queue } from './Queue'
import { warningCount, WorkNotices } from './WorkNotices'
import { SetupCheck } from './Setup'
import { SubAgents } from './SubAgents'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AGENTS, usesClaude, usesLocalModel, STATE_LABEL, WAIT_REASON, needsYou, sessionState, type AgentId, type Ticket, type Presence, type GithubStatus, type Project, type Session, type Settings, type TeamsView } from '../../shared/types'
import { disposeTerminal, getTerminal, setTerminalTheme } from './terminals'
import { Dashboard } from './Dashboard'
import { StoppedNotice } from './StoppedNotice'
import { Notifications } from './Notifications'
import { TicketBrowser } from './TicketBrowser'
import { isIssue, rememberTicketRepo, repoForTicket, type TicketSource } from './tickets'
import { SessionStats } from './SessionStats'
import { SearchBox, SearchResults } from './Search'
import { Icon, type IconName } from './Icon'
import { ToolsPanel, type ToolsTab } from './Tools'
import { AgentRuns } from './AgentRuns'
import type { AgentView } from '../../shared/agents'
import type { ProfileView } from '../../shared/profiles'
import { ProfilePicker } from './Profiles'
import { RivalModelTip } from './RivalModelTip'
import { TeamDialog } from './TeamDialog'
import { ContextNote } from './InitialContext'
import { SettingsDialog } from './SettingsDialog'
import { LearningDialog } from './LearningDialog'
import { backdrop } from './backdrop'
import { useDialog } from './dialog'
import mark from '../../../assets/brand/mark.svg'
import markLight from '../../../assets/brand/mark-light.svg'

const RECENT_KEY = 'agentdeck.recentRepos'
const recentRepos = (): string[] => JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
const rememberRepo = (repo: string) =>
  localStorage.setItem(RECENT_KEY, JSON.stringify([repo, ...recentRepos().filter((r) => r !== repo)].slice(0, 8)))
const isMac = window.api.platform === 'darwin'
/** Shortcut modifier: Cmd on macOS, Ctrl elsewhere. */
const MOD = isMac ? '⌘' : 'Ctrl+'

const projectName = (repoKey: string) => repoKey.split('/').pop() ?? repoKey

const COLLAPSED_KEY = 'agentdeck.collapsed'
const loadCollapsed = (): Set<string> => new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]'))

interface ProjectGroup {
  key: string
  name: string
  sessions: Session[]
  teammates: Presence[]
}
interface TeamGroup {
  id: string
  name: string
  ok: boolean
  projects: ProjectGroup[]
}

/** Team › project › sessions, with teammates' live sessions under the project they are working on. */
type View = 'sessions' | 'overview' | 'tools'

function buildTree(view: TeamsView | null, sessions: Session[], teammates: Presence[]): TeamGroup[] {
  const teams = view?.teams ?? [{ id: 'personal', name: 'Personal', ok: true }]
  const known = new Set(teams.map((t) => t.id))
  const teamOf = (id?: string) => (id && known.has(id) ? id : 'personal')
  return teams.map((t) => {
    const projects = new Map<string, ProjectGroup>()
    const project = (key: string) => {
      if (!projects.has(key)) projects.set(key, { key, name: projectName(key), sessions: [], teammates: [] })
      return projects.get(key)!
    }
    for (const s of sessions) if (teamOf(s.teamId) === t.id) project(s.repoKey).sessions.push(s)
    for (const p of teammates) if (p.teamId === t.id) project(p.repo).teammates.push(p)
    return { id: t.id, name: t.name, ok: t.ok, projects: [...projects.values()].sort((a, b) => a.name.localeCompare(b.name)) }
  })
}

export function App() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [showNew, setShowNew] = useState(false)
  const [pendingAction, setPendingAction] = useState<{ id: string; action: 'rename' | 'learning' | 'changes'; n: number } | null>(null)
  const [showTeam, setShowTeam] = useState(false)
  const [teamSettingsId, setTeamSettingsId] = useState<string | null>(null)
  const [newTeam, setNewTeam] = useState<string | undefined>()
  const [teams, setTeams] = useState<TeamsView | null>(null)
  const suggested = useReviewCount()
  const [teammates, setTeammates] = useState<Presence[]>([])
  const [collapsed, setCollapsed] = useState(loadCollapsed)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  useEffect(() => {
    void window.api.settings().then((r) => setSettings(r.settings))
    return window.api.onSettings(setSettings)
  }, [])
  useAppearance(settings)
  const openRef = useRef<(id: string) => void>(() => {})
  const stepRef = useRef<(by: number) => void>(() => {})
  // The app menu and the menu bar / tray icon.
  useEffect(
    () =>
      window.api.onCommand((c) => {
        // A dialog is modal: the menu does not stack another on it, or act on what is behind it.
        const modal = !!document.querySelector('.modal-bg')
        if (modal && ['new-session', 'tickets', 'add-tasks', 'teams', 'settings', 'search', 'notifications', 'step-session'].includes(c.type)) return
        if (modal && c.type === 'session-action' && (c.action === 'rename' || c.action === 'learning' || c.action === 'changes')) return
        if (c.type === 'session-action') {
          if (c.action === 'split') {
            setView('sessions')
            setSplitIdState((cur) => {
              const next = cur === c.id ? null : c.id
              if (next) localStorage.setItem('agentdeck.split', next)
              else localStorage.removeItem('agentdeck.split')
              return next
            })
            setRightFocused(true)
          } else if (c.action === 'archived') {
            disposeTerminal(c.id)
            setSplitIdState((cur) => (cur === c.id ? null : cur))
            setActiveId((cur) => (cur === c.id ? null : cur))
          } else {
            openRef.current(c.id)
            // The session view picks this up once it shows that session.
            setPendingAction({ id: c.id, action: c.action, n: Date.now() })
          }
        } else if (c.type === 'open-session') openRef.current(c.id)
        else if (c.type === 'new-session') setShowNew(true)
        else if (c.type === 'tickets') (setShowNew(false), setStartOn(null), setBrowsing(true))
        else if (c.type === 'overview') setPanel(true)
        else if (c.type === 'toggle-overview') toggleOverview()
        else if (c.type === 'tools') setView('tools')
        else if (c.type === 'agents') openTools('agents')
        else if (c.type === 'review') openTools('review')
        else if (c.type === 'sessions') setView('sessions')
        else if (c.type === 'settings') (setSettingsTab(c.tab === 'data' ? 'data' : undefined), setShowSettings(true))
        else if (c.type === 'teams') setShowTeam(true)
        else if (c.type === 'add-tasks') (setView('sessions'), setPlan({ repo: '', agent: 'claude', model: '', text: '', solo: true }))
        else if (c.type === 'notifications') window.dispatchEvent(new Event('agentdeck:notifications'))
        else if (c.type === 'search') {
          const box = document.querySelector<HTMLInputElement>('.side-search input')
          box?.focus()
          box?.select()
        } else if (c.type === 'step-session') stepRef.current(c.by)
        else if (c.type === 'open-plan') (setView('sessions'), setOpenPlan(c.key))
      }),
    []
  )
  const [view, setViewState] = useState<View>(() => {
    const v = localStorage.getItem('agentdeck.view')
    return v === 'overview' || v === 'tools' ? v : 'sessions'
  })
  const setView = (v: View) => {
    localStorage.setItem('agentdeck.view', v)
    setViewState(v)
  }
  // The Overview beside your sessions; 'overview' as a view is the same thing expanded to the whole window.
  const [panel, setPanelState] = useState(() => localStorage.getItem('agentdeck.overviewPanel') === 'true')
  const setPanel = (open: boolean) => {
    localStorage.setItem('agentdeck.overviewPanel', String(open))
    setPanelState(open)
  }
  // From the expanded view it goes back to the sessions with nothing beside them. Reads storage: the menu handler is set up once.
  const toggleOverview = () => {
    if (localStorage.getItem('agentdeck.view') === 'overview') {
      setView('sessions')
      setPanel(false)
    } else setPanel(localStorage.getItem('agentdeck.overviewPanel') !== 'true')
  }
  // Split view: a second session beside the first. Sidebar clicks go to whichever pane you used last.
  const [splitId, setSplitIdState] = useState<string | null>(() => localStorage.getItem('agentdeck.split'))
  const [rightFocused, setRightFocused] = useState(false)
  const setSplitId = (id: string | null) => {
    if (id) localStorage.setItem('agentdeck.split', id)
    else localStorage.removeItem('agentdeck.split')
    setSplitIdState(id)
    setRightFocused(!!id)
  }
  const openSession = (id: string) => {
    if (splitId && rightFocused && id !== activeId) setSplitId(id)
    else if (splitId === id) setRightFocused(true)
    else setActiveId(id)
    setView('sessions')
  }
  openRef.current = openSession
  const [popped, setPopped] = useState(false)
  useEffect(() => {
    void window.api.overviewWindowOpen().then(setPopped)
    return window.api.onOverviewWindow(setPopped)
  }, [])
  const [toolsTab, setToolsTab] = useState<ToolsTab>('ideas')
  const openTools = (tab: ToolsTab) => {
    setToolsTab(tab)
    setView('tools')
  }
  const [query, setQuery] = useState('')
  const toggle = (key: string) =>
    setCollapsed((cur) => {
      const next = new Set(cur)
      if (!next.delete(key)) next.add(key)
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]))
      return next
    })

  // Teams and teammates' sessions, refreshed every 10 seconds.
  useEffect(() => {
    const load = () => {
      void window.api.teams().then(setTeams)
      void window.api.teamPresence().then(setTeammates)
    }
    load()
    const t = setInterval(load, 10_000)
    return () => clearInterval(t)
  }, [showTeam, teamSettingsId])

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
      if (!(isMac ? e.metaKey : e.ctrlKey) || document.querySelector('.modal-bg')) return
      // ⌘N, ⌘0, ⌘, and text size come from the app menu (commands below).
      if (/^[1-9]$/.test(e.key)) {
        const s = ordered[Number(e.key) - 1]
        if (s) openSession(s.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const tree = useMemo(() => buildTree(teams, sessions, teammates), [teams, sessions, teammates])
  // ⌘1…⌘9 follow the sidebar's order.
  const ordered = tree.flatMap((t) => t.projects.flatMap((p) => p.sessions))
  const multiTeam = (teams?.teams.length ?? 1) > 1
  const offline = teams?.teams.filter((t) => !t.ok) ?? []
  const pending = teams?.teams.reduce((n, t) => n + t.pending, 0) ?? 0

  const active = sessions.find((s) => s.id === activeId) ?? sessions[0] ?? null
  useEffect(() => {
    if (active && active.id !== activeId) setActiveId(active.id)
  }, [active, activeId])
  const waiting = sessions.filter(needsYou).length
  stepRef.current = (by) => {
    const at = ordered.findIndex((s) => s.id === (splitId && rightFocused ? splitId : active?.id))
    const to = ordered[(at + by + ordered.length) % ordered.length]
    if (to) openSession(to.id)
  }
  const [sideWidth, setSideWidth] = useSidebarWidth()
  const [plan, setPlan] = useState<Prefill | null>(null)
  const [openPlan, setOpenPlan] = useState('')
  const [linear, setLinear] = useState(false)
  const [browsing, setBrowsing] = useState(false)
  // Which Settings tab to open on, when something sends you there for a reason.
  const [settingsTab, setSettingsTab] = useState<'connections' | 'data'>()
  const connect = () => (setBrowsing(false), setShowNew(false), setStartOn(null), setSettingsTab('connections'), setShowSettings(true))
  const [startOn, setStartOn] = useState<Ticket | null>(null)
  // Again after Settings closes: that is where Linear is connected.
  useEffect(() => void window.api.linearStatus()?.then((s) => setLinear(!!s?.connected), () => {}), [showSettings])
  const [github, setGithub] = useState<GithubStatus | null>(null)
  // Again after the New session dialog closes: you may have connected from its Clone panel.
  useEffect(() => void window.api.githubStatus()?.then(setGithub, () => {}), [showNew])
  const split = splitId && splitId !== active?.id ? (sessions.find((s) => s.id === splitId) ?? null) : null
  // The menu bar's Session menu acts on the session in front of you: the focused half of a split, none outside Sessions.
  const shownId = view !== 'sessions' ? null : ((split && rightFocused ? split.id : active?.id) ?? null)
  const besideId = view === 'sessions' ? (split?.id ?? null) : null
  useEffect(() => window.api.sessionShown?.(shownId, besideId), [shownId, besideId])

  const ticketSources: TicketSource[] = [...(linear ? ['linear' as const] : []), ...(github?.state === 'ready' ? ['github' as const] : [])]
  // The ticket shortcut with nothing connected opens New session, which says how to connect.
  useEffect(() => {
    if (browsing && !ticketSources.length) (setBrowsing(false), setShowNew(true))
  }, [browsing, ticketSources.length])

  return (
    <div className={`app ${panel && !popped && view !== 'overview' ? 'with-panel' : ''}`} style={{ '--side': `${sideWidth}px` } as React.CSSProperties}>
      <aside className="sidebar">
        <div className="brand">
          <img className="for-dark" src={mark} alt="" />
          <img className="for-light" src={markLight} alt="" />
          AgentDeck
          {waiting > 0 && <span className="badge" title="Sessions that need you">{waiting}</span>}
        </div>
        <button className="primary" onClick={() => setShowNew(true)}>
          <Icon name="plus" size={15} /> New session <kbd>{MOD}N</kbd>
        </button>
        {ticketSources.length > 0 && (
          <button type="button" className="tickets-open" title="New session from a ticket" onClick={() => setBrowsing(true)}>
            <Icon name="ticket" size={14} /> Tickets <kbd>{isMac ? '⇧⌘N' : 'Ctrl+Shift+N'}</kbd>
          </button>
        )}
        <div className="tabs view-switch" role="group" aria-label="View">
          <button aria-current={view === 'sessions' ? 'page' : undefined} className={view === 'sessions' ? 'on' : ''} onClick={() => setView('sessions')}>
            <Icon name="terminal" size={14} />
            Sessions
          </button>
          <button aria-pressed={panel || view === 'overview'} className={panel || view === 'overview' ? 'on' : ''} onClick={popped ? () => window.api.popOutOverview() : toggleOverview} title={`Show or hide the Overview (${MOD}0)`}>
            <Icon name="overview" size={14} />
            Overview
            <ReviewBadge count={suggested} />
          </button>
          <button aria-current={view === 'tools' ? 'page' : undefined} className={view === 'tools' ? 'on' : ''} onClick={() => openTools('ideas')}>
            <Icon name="tools" size={14} />
            Tools
          </button>
        </div>
        <SearchBox query={query} onQuery={setQuery} />
        {query.trim() ? (
          <SearchResults query={query} sessions={sessions} activeId={view === 'sessions' ? activeId : null} onOpen={openSession} />
        ) : (
        <nav className="tree">
          {tree.map((team) => {
            const hideTeam = !multiTeam && team.id === 'personal'
            if (team.id === 'personal' && multiTeam && team.projects.length === 0) return null
            const teamOpen = hideTeam || !collapsed.has(`t:${team.id}`)
            const teamWaiting = team.projects.reduce((n, p) => n + p.sessions.filter(needsYou).length, 0)
            return (
              <section key={team.id} className="tree-team">
                {!hideTeam && (
                  <div className="tree-head team-head">
                    <button className="disclosure" aria-expanded={teamOpen} onClick={() => toggle(`t:${team.id}`)}>
                      <span className="chev">›</span>
                      <span className="tree-name">{team.name}</span>
                      {!team.ok && <span className="warn small-dot" title="Offline">●</span>}
                      {!teamOpen && teamWaiting > 0 && <span className="badge">{teamWaiting}</span>}
                    </button>
                    <button
                      className="tree-add"
                      title={`New session in ${team.name}`}
                      onClick={() => {
                        setNewTeam(team.id)
                        setShowNew(true)
                      }}
                    >
                      +
                    </button>
                    <button
                      className="tree-settings"
                      title={`${team.name} settings`}
                      onClick={() => setTeamSettingsId(team.id)}
                    >
                      <Icon name="gear" size={14} />
                    </button>
                  </div>
                )}
                <div className={`tree-body ${teamOpen ? 'open' : ''}`}>
                  <div className="tree-inner">
                    {team.projects.length === 0 && <p className="tree-empty">No sessions yet</p>}
                    {team.projects.map((p) => {
                      const key = `p:${team.id}:${p.key}`
                      const open = !collapsed.has(key)
                      const pWaiting = p.sessions.filter(needsYou).length
                      return (
                        <div key={p.key} className="tree-project">
                          <button className="disclosure project-head" aria-expanded={open} onClick={() => toggle(key)} title={p.key}>
                            <span className="chev">›</span>
                            <span className="tree-name">{p.name}</span>
                            <span className="count">{!open && pWaiting > 0 ? <span className="badge">{pWaiting}</span> : p.sessions.length + p.teammates.length}</span>
                          </button>
                          <div className={`tree-body ${open ? 'open' : ''}`}>
                            <div className="tree-inner">
                              {[...p.sessions].sort((a, b) => Number(!!a.resolved) - Number(!!b.resolved)).map((s) => (
                                <button
                                  key={s.id}
                                  className={`session ${s.resolved ? 'resolved' : ''} ${view === 'sessions' && (s.id === activeId || s.id === split?.id) ? 'active' : ''}`}
                                  onClick={() => openSession(s.id)}
                                  onContextMenu={(e) => {
                                    e.preventDefault()
                                    window.api.sessionMenu(s.id)
                                  }}
                                  onKeyDown={(e) => {
                                    // The keyboard's way to the same menu, and to renaming.
                                    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) (e.preventDefault(), window.api.sessionMenu(s.id))
                                    else if (e.key === 'F2') (e.preventDefault(), openSession(s.id), setPendingAction({ id: s.id, action: 'rename', n: Date.now() }))
                                  }}
                                  title="Right-click or Shift+F10 for actions, F2 to rename"
                                >
                                  <span className={`dot ${sessionState(s)}`} title={STATE_LABEL[sessionState(s)]} />
                                  <span className="session-title">{s.title}</span>
                                  {warningCount(s) > 0 && <span className="warn-mark" title="Has warnings: open the session for details"><Icon name="alert" size={12} /></span>}
                                  {!!s.subagents?.running && (
                                    <span className="sub-count" title={`${s.subagents.running} sub-agent${s.subagents.running === 1 ? '' : 's'} working`}>
                                      <Icon name="users" size={11} />
                                      {s.subagents.running}
                                    </span>
                                  )}
                                  {!!s.news?.length && (
                                    <span className="news-count" title={`${s.news.length} new lesson${s.news.length === 1 ? '' : 's'} for this repo`}>
                                      <Icon name="bulb" size={11} />
                                      {s.news.length}
                                    </span>
                                  )}
                                  <span className="agent">{AGENTS[s.agent].label}</span>
                                </button>
                              ))}
                              {p.teammates.map((m) => (
                                <div
                                  key={m.id}
                                  className="session teammate"
                                  title={`${m.user} · ${m.machine}${m.tickets?.length ? ` · ${m.tickets.join(', ')}` : ''}${m.branch ? ` · ${m.branch}` : ''}${m.agent in AGENTS ? ` · ${AGENTS[m.agent].label}` : ''}${m.model ? ` · ${m.model}` : ''}${m.reason && WAIT_REASON[m.reason] ? ` · ${WAIT_REASON[m.reason]}` : ''}`}
                                >
                                  <span className={`dot ${m.status}`} />
                                  <span className="session-title">{m.title}</span>
                                  <span className="agent who">
                                    {m.machine.startsWith('remote') && <span className="remote-tag">remote</span>}
                                    {m.user}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </section>
            )
          })}
        </nav>
        )}
        <div className="spacer" />
        {github?.state === 'ready' && (
          <div className="github-profile" title={`Signed in to GitHub as ${github.login}`}>
            {github.avatar && <img src={github.avatar} alt="" />}
            <span>{github.name}</span>
          </div>
        )}
        {view === 'sessions' && <Queue compact sessions={sessions} onOpen={openSession} prefill={plan} onPrefilled={() => setPlan(null)} openPlan={openPlan} onPlanOpened={() => setOpenPlan('')} />}
        <div className="footer">
        <button className="team-status" onClick={() => setShowTeam(true)} title={offline.map((t) => `${t.name}: ${t.error}`).join('\n') || 'Your teams'}>
          <span className={`dot ${offline.length ? 'waiting' : 'running static'}`} />
          <span className="team-text">
            {multiTeam ? `${teams!.teams.length - 1} team${teams!.teams.length > 2 ? 's' : ''}` : 'Local only · add a team'}
            {(offline.length > 0 || pending > 0) && (
              <small>
                {offline.length > 0 && <span className="warn">{offline.length} offline</span>}
                {offline.length > 0 && pending > 0 && ' · '}
                {pending > 0 && <span className="muted">{pending} to upload</span>}
              </small>
            )}
          </span>
        </button>
        <Notifications
          onOpen={({ command: c }) => {
            if (c.type === 'open-session') openSession(c.id)
            else if (c.type === 'open-plan') (setView('sessions'), setOpenPlan(c.key))
            else if (c.type === 'tools') setView('tools')
            else if (c.type === 'review') openTools('review')
            else if (c.type === 'settings') (setSettingsTab(c.tab === 'data' ? 'data' : undefined), setShowSettings(true))
            else setView('sessions')
          }}
        />
        <button className="icon-button" onClick={() => setShowSettings(true)} title={`Settings (${MOD},)`} aria-label="Settings">
          <Icon name="gear" size={16} />
        </button>
        </div>
      </aside>
      <Resizer width={sideWidth} onWidth={setSideWidth} />
      <main className="main">
        {view === 'overview' ? (
          <Dashboard sessions={sessions} teammates={teammates} teams={teams} onOpen={openSession} onTools={() => openTools('ideas')} onReview={() => openTools('review')} />
        ) : view === 'tools' ? (
          <ToolsPanel tab={toolsTab} onAddTeam={() => setShowTeam(true)} />
        ) : active ? (
          <div className={`split ${split ? 'on' : ''}`}>
            <div className={`pane ${split && !rightFocused ? 'focused' : ''}`} onMouseDownCapture={() => setRightFocused(false)}>
              <SessionView
                key={active.id}
                session={active}
                action={pendingAction?.id === active.id ? pendingAction : undefined}
                onActionDone={() => setPendingAction(null)}
              />
            </div>
            {split && (
              <div className={`pane ${rightFocused ? 'focused' : ''}`} onMouseDownCapture={() => setRightFocused(true)}>
                <SessionView
                  key={split.id}
                  session={split}
                  action={pendingAction?.id === split.id ? pendingAction : undefined}
                  onActionDone={() => setPendingAction(null)}
                  onCloseSplit={() => setSplitId(null)}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="empty">
            <img className="hero for-dark" src={mark} alt="" />
            <img className="hero for-light" src={markLight} alt="" />
            <h1>Your agents, one team.</h1>
            <p>Plan work with teammates who run their own agents, and share what they learn. Claude, Codex and Gemini run side by side, each on its own branch.</p>
            <button className="primary" onClick={() => setShowNew(true)}>New session <kbd>{MOD}N</kbd></button>
            <SetupCheck />
          </div>
        )}
      </main>
      {panel && !popped && view !== 'overview' && (
        <aside className="overview-panel" aria-label="Overview">
          <div className="panel-bar">
            <button className="icon-button" title="Open in its own window (for a second screen)" aria-label="Pop the Overview out" onClick={() => window.api.popOutOverview()}>
              <Icon name="popout" size={14} />
            </button>
            <button className="icon-button" title="Expand to the whole window" aria-label="Expand the Overview" onClick={() => setView('overview')}>
              <Icon name="expand" size={14} />
            </button>
            <button className="icon-button" title={`Hide (${MOD}0)`} aria-label="Hide the Overview" onClick={() => setPanel(false)}>
              <Icon name="close" size={14} />
            </button>
          </div>
          <Dashboard sessions={sessions} teammates={teammates} teams={teams} onOpen={openSession} onTools={() => openTools('ideas')} onReview={() => openTools('review')} />
        </aside>
      )}
      {(showTeam || teamSettingsId) && (
        <TeamDialog
          initial={teamSettingsId ? { name: 'team', id: teamSettingsId } : undefined}
          onClose={() => {
            setShowTeam(false)
            setTeamSettingsId(null)
          }}
        />
      )}
      {showSettings && settings && <SettingsDialog settings={settings} initialTab={settingsTab} onClose={() => (setShowSettings(false), setSettingsTab(undefined))} />}
      {browsing && ticketSources.length > 0 && (
        <TicketBrowser
          sources={ticketSources}
          sessions={sessions}
          onClose={() => setBrowsing(false)}
          onConnect={connect}
          onOpenSession={(id) => (setBrowsing(false), openSession(id))}
          onStart={(i) => (setBrowsing(false), setStartOn(i), setShowNew(true))}
        />
      )}
      {showNew && (
        <NewSession
          sources={ticketSources}
          sessions={sessions}
          onConnect={connect}
          initialTicket={startOn}
          onOpenSession={(id) => (setShowNew(false), setStartOn(null), openSession(id))}
          onPlan={(p) => (setShowNew(false), setNewTeam(undefined), setView('sessions'), setPlan(p))}
          onManageProfiles={() => (setShowNew(false), setNewTeam(undefined), openTools('profiles'))}
          teams={teams}
          initialTeam={newTeam}
          onClose={() => (setShowNew(false), setNewTeam(undefined), setStartOn(null))}
          onCreated={(s) => {
            setShowNew(false)
            setNewTeam(undefined)
            setStartOn(null)
            openSession(s.id)
          }}
        />
      )}
    </div>
  )
}


/** A toolbar button: icon and label, or the icon alone when the window is narrow (the label stays as its name). */
function Act({
  icon,
  label,
  onClick,
  className,
  role,
  on,
  title,
  pressed
}: {
  icon: IconName
  label: string
  onClick: () => void
  className?: string
  role?: 'tab'
  on?: boolean
  /** A longer tooltip than the label. */
  title?: string
  /** For a switch: whether it is on. */
  pressed?: boolean
}) {
  return (
    <button
      className={`act ${className ?? ''} ${on ? 'on' : ''}`}
      onClick={onClick}
      title={title ?? label}
      aria-label={label}
      aria-pressed={pressed}
      role={role}
      aria-selected={role ? !!on : undefined}
    >
      <Icon name={icon} size={14} />
      <span className="act-label">{label}</span>
    </button>
  )
}

/** A session shortcut as this platform writes it. */
const shortcut = (key: string) => (isMac ? `⇧⌘${key === 'Enter' ? '↩' : key}` : `Ctrl+Shift+${key}`)

function SessionView({
  session,
  action,
  onActionDone,
  onCloseSplit
}: {
  session: Session
  action?: { action: 'rename' | 'learning' | 'changes'; n: number }
  onActionDone?: () => void
  onCloseSplit?: () => void
}) {
  // Chat or terminal is your choice, kept for every session that has a chat view; Changes sits over either.
  const chats = usesClaude(session.agent)
  const mode = session.chat ? 'chat' : 'terminal'
  // Switching restarts the agent, which would drop a turn or a question in progress.
  const busy = session.status === 'running' || (session.status === 'waiting' && session.attention === 'input')
  const [changes, setChanges] = useState(false)
  const tab = changes ? 'changes' : chats ? mode : 'terminal'
  const show = (next: 'chat' | 'terminal') => {
    setChanges(false)
    if (next !== mode) void run(window.api.setChat(session.id, next === 'chat'))
  }
  const [renaming, setRenaming] = useState(false)
  const [error, setError] = useState('')
  const run = (p: Promise<unknown>) => p.catch((e: Error) => setError(e.message))

  const [learning, setLearning] = useState(false)
  const saveLearning = () => setLearning(true)

  // From the sidebar's right-click menu.
  useEffect(() => {
    if (!action) return
    if (action.action === 'rename') setRenaming(true)
    else if (action.action === 'changes') setChanges((c) => !c)
    else saveLearning()
    onActionDone?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action?.n])

  return (
    <div className="session-view">
      <header className="toolbar">
        <div className="title-block">
          {renaming ? (
            <input
              className="title rename"
              autoFocus
              defaultValue={session.title}
              aria-label="Session name"
              maxLength={120}
              onFocus={(e) => e.target.select()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') {
                  e.currentTarget.value = session.title
                  e.currentTarget.blur()
                }
              }}
              onBlur={(e) => {
                const t = e.target.value.trim()
                setRenaming(false)
                if (t && t !== session.title) void run(window.api.renameSession(session.id, t))
              }}
            />
          ) : (
            <button
              className="title"
              title="Rename: double-click, or press Enter"
              onDoubleClick={() => setRenaming(true)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === 'F2') && (e.preventDefault(), setRenaming(true))}
            >
              {session.title}
              <span className="rename-hint" role="presentation" onClick={() => setRenaming(true)}>
                <Icon name="pencil" size={12} />
              </span>
            </button>
          )}
          <div className="meta muted" title={`${session.branch} ← ${session.baseBranch}`}>
            {session.ticket?.url && (
              <a className="ticket-link" href={session.ticket.url} target="_blank" rel="noreferrer" title={`${session.ticket.title} (open in the browser)`}>
                <Icon name="ticket" size={12} />
                {session.ticket.identifier}{session.moreTickets?.length ? ` +${session.moreTickets.length}` : ''}
              </a>
            )}
            <span className="mono branch">{session.branch}</span>
            <PrChip session={session} />
            {session.hidden && <span className="meta-hidden" title="Hidden from teammates">· hidden</span>}
            <span className="meta-rest">
              {' · '}
              {AGENTS[session.agent].label}
              {session.model ? ` (${session.model})` : ''}{session.profile ? ` · Profile: ${session.profile.name}` : ''}
              {session.profile?.problem && <span className="warn" title={session.profile.problem}>Profile problem</span>} · {STATE_LABEL[sessionState(session)]}
              {session.exitCode !== undefined && session.exitCode !== 0 && ` (${session.exitCode})`}
            </span>
          </div>
        </div>
        <WorkNotices session={session} />
        <div className="tabs" role="tablist" aria-label="View">
          {chats ? (
            <>
              {(['chat', 'terminal'] as const).map((v) => (
                <button key={v} type="button" role="tab" aria-selected={tab === v} disabled={v !== mode && busy} title={v !== mode && busy ? 'Wait for the agent to finish its turn' : v === mode ? undefined : 'Restarts the agent and resumes the conversation'} className={tab === v ? 'on' : ''} onClick={() => show(v)}>
                  {v === 'chat' ? 'Chat' : 'Terminal'}
                </button>
              ))}
            </>
          ) : (
            <Act icon="terminal" label="Terminal" title={`Terminal (${shortcut('D')} switches)`} role="tab" on={tab === 'terminal'} onClick={() => setChanges(false)} />
          )}
          <Act icon="changes" label="Changes" title={`Changes (${shortcut('D')} switches)`} role="tab" on={tab === 'changes'} onClick={() => setChanges(true)} />
        </div>
        {/* The everyday three. Everything else is under More and in the Session menu, each with its shortcut. */}
        <div className="actions">
          {session.status === 'exited' && (
            <Act icon="play" label="Resume" title={`Resume (${shortcut('Enter')})`} onClick={() => void run(window.api.restart(session.id))} />
          )}
          {session.agent === 'claude' && (session.remoteControl || session.remotePending) && (
            <Act
              icon="phone"
              label={session.remotePending ? (session.remoteControl ? 'Remote: on next' : 'Remote: off next') : 'Remote on'}
              title={
                session.remotePending
                  ? 'Waiting for the agent to finish its turn. Click to cancel.'
                  : `Remote control is on: find this session on claude.ai or the Claude app. Turning it off restarts the agent and resumes the conversation (${shortcut('M')}).`
              }
              pressed={!!session.remoteControl}
              on={!!session.remoteControl}
              onClick={() => void run(window.api.setRemoteControl(session.id, !session.remoteControl))}
            />
          )}
          {session.agent !== 'shell' && (
            <Act icon="agent" label="Agent" title={`Call one of your agents on this session (${shortcut('E')})`} onClick={() => window.api.agentMenu(session.id)} />
          )}
          <Act icon="more" label="More" title="More actions for this session, with their shortcuts" onClick={() => window.api.sessionMenu(session.id)} />
          {onCloseSplit && <Act icon="close" label="Close split" onClick={onCloseSplit} />}
        </div>
      </header>
      <NextStep session={session} onError={setError} />
      <NewLessons session={session} onError={setError} />
      <SubAgents session={session} />
      <AgentRuns sessionId={session.id} />
      <SessionStats session={session} onError={setError} />
      {error && <div className="error" onClick={() => setError('')}>{error}</div>}
      <div className="term-wrap" style={{ display: tab === 'terminal' ? 'flex' : 'none' }}>
        <TerminalPane id={session.id} visible={tab === 'terminal'} />
        <StoppedNotice session={session} onResume={() => void run(window.api.restart(session.id))} />
      </div>
      {tab === 'chat' && <Chat key={session.id} session={session} onResume={() => void run(window.api.restart(session.id))} />}
      {tab === 'changes' && <Changes session={session} onError={setError} />}
      {learning && <LearningDialog session={session} onClose={() => setLearning(false)} />}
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

function NewSession({
  sources,
  sessions,
  initialTicket,
  onConnect,
  onOpenSession,
  teams,
  initialTeam,
  onClose,
  onCreated,
  onPlan,
  onManageProfiles
}: {
  sources: TicketSource[]
  sessions: Session[]
  /** Chosen in the ticket browser. */
  initialTicket: Ticket | null
  onConnect: () => void
  onOpenSession: (id: string) => void
  teams: TeamsView | null
  initialTeam?: string
  onClose: () => void
  onCreated: (s: Session) => void
  onPlan: (p: Prefill) => void
  onManageProfiles: () => void
}) {
  const [queued, setQueued] = useState('')
  const [parallel, setParallel] = useState(true)
  const [atOnce, setAtOnce] = useState(3)
  // '' = the team this repo was last used with (decided by the main process).
  const [teamId, setTeamId] = useState(initialTeam ?? '')
  const [repo, setRepo] = useState(recentRepos()[0] ?? '')
  const [branches, setBranches] = useState<string[]>([])
  const [base, setBase] = useState('')
  // Your agents for this project, and the one to set up with the session.
  const [myAgents, setMyAgents] = useState<AgentView[]>([])
  const [reviewAgent, setReviewAgent] = useState('')
  const [profiles, setProfiles] = useState<ProfileView[]>([])
  const [profileId, setProfileId] = useState(localStorage.getItem('agentdeck.profile') ?? '')
  const [agent, setAgent] = useState<AgentId>((localStorage.getItem('agentdeck.agent') as AgentId) ?? 'claude')
  const [title, setTitle] = useState(initialTicket ? `${initialTicket.identifier} ${initialTicket.title}` : '')
  const [ticket, setTicket] = useState<Ticket | null>(initialTicket)
  const [choosing, setChoosing] = useState(false)
  const dialog = useDialog(onClose)
  const [startTicket, setStartTicket] = useState(localStorage.getItem('agentdeck.startTicket') !== 'false')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [installed, setInstalled] = useState<Record<AgentId, string | null> | null>(null)
  const [favorite, setFavorite] = useState<AgentId | ''>('')
  const [defaults, setDefaults] = useState<Settings['agentModels']>({})
  const [model, setModel] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [from, setFrom] = useState('')
  const [setups, setSetups] = useState<Settings['repoSetup']>({})
  const [setup, setSetup] = useState('')
  const [checks, setChecks] = useState<Settings['repoCheck']>({})
  const [check, setCheck] = useState('')
  const [remote, setRemote] = useState(false)
  const [hidden, setHidden] = useState(false)
  // Who this project is shared with when "Share with" is left alone.
  const [repoTeam, setRepoTeam] = useState('personal')
  useEffect(() => {
    let stale = false
    setRepoTeam('personal')
    if (repo) void window.api.teamForRepo?.(repo).then((t) => !stale && setRepoTeam(t ?? 'personal'), () => {})
    return () => void (stale = true)
  }, [repo])
  const [remoteDefault, setRemoteDefault] = useState(false)
  const [more, setMore] = useState(false)
  const [projects, setProjects] = useState<Project[]>([])
  const loadProjects = () => void window.api.projects().then((p) => setProjects(p ?? []))
  useEffect(loadProjects, [])
  // A ticket brings its project with it, once the projects are known.
  useEffect(() => {
    const path = ticket && repoForTicket(ticket, projects)
    if (path) setRepo(path)
  }, [ticket, projects.length])

  useEffect(() => {
    void Promise.all([window.api.agents(), window.api.settings()]).then(([a, { settings }]) => {
      setInstalled(a)
      setFavorite(settings.favoriteAgent)
      // The queue's own setting: the box shows what will happen.
      setParallel(settings.maxParallel > 1)
      setAtOnce(Math.max(settings.maxParallel, 2))
      setDefaults(settings.agentModels)
      setSetups(settings.repoSetup)
      setChecks(settings.repoCheck)
      setRemote(settings.remoteControlDefault)
      setRemoteDefault(settings.remoteControlDefault)
      // The favorite agent first, then the last one used; always one that is installed.
      setAgent((cur) => {
        const want = settings.favoriteAgent || cur
        return a[want] ? want : (Object.keys(a) as AgentId[]).find((id) => a[id]) ?? want
      })
    })
  }, [])

  // A profile belongs to Claude Code (and Ollama, which runs it); a deleted one is forgotten.
  const profile = usesClaude(agent) ? profiles.find((p) => p.id === profileId) : undefined

  // The models to offer, and the agent's default model.
  useEffect(() => {
    setModel(defaults[agent] ?? '')
    setModels([])
    if (agent === 'shell') return
    void window.api.models(agent).then((m) => {
      setModels(m)
      if (usesLocalModel(agent)) setModel((cur) => cur || m[0] || '')
    })
  }, [agent, defaults])
  useEffect(() => {
    if (profile?.model) setModel(profile.model)
    else setModel((cur) => (profiles.some((p) => p.model && p.model === cur) ? (defaults[agent] ?? '') : cur))
  }, [profile?.id, agent, defaults])

  const saveDefaults = async (patch: Partial<Settings>) => {
    const r = await window.api.setSettings(patch)
    setFavorite(r.favoriteAgent)
    setRemoteDefault(r.remoteControlDefault)
    setDefaults(r.agentModels)
  }

  useEffect(() => {
    if (!repo) return
    window.api
      .listBranches(repo)
      .then((b) => {
        setBranches(b)
        setBase((cur) => (b.includes(cur) ? cur : b.includes('main') ? 'main' : b[0] ?? ''))
        setError(b.length ? '' : 'This repository has no commits yet. Make a first commit, then start a session.')
      })
      .catch(() => {
        setBranches([])
        setBase('')
        setError('Not a git repository')
      })
  }, [repo])

  useEffect(() => {
    let stale = false
    setMyAgents([])
    setReviewAgent('')
    if (repo) void window.api.agentsForRepo?.(repo).then((a) => !stale && setMyAgents(a ?? []), () => {})
    return () => void (stale = true)
  }, [repo])
  useEffect(() => void window.api.profiles?.().then((v) => setProfiles(v?.profiles ?? []), () => {}), [])
  useEffect(() => setSetup(setups[repo] ?? ''), [repo, setups])
  useEffect(() => setCheck(checks[repo] ?? ''), [repo, checks])

  const submit = async () => {
    setBusy(true)
    try {
      const s = await window.api.createSession({
        repo,
        agent,
        title: title.trim() || (ticket ? `${ticket.identifier} ${ticket.title}` : ''),
        baseBranch: base,
        ...(model.trim() && agent !== 'shell' && { model: model.trim() }),
        ...(from.trim() && { from: from.trim() }),
        ...(setup.trim() && { setup: setup.trim() }),
        ...(agent === 'claude' && { remoteControl: remote }),
        ...(reviewAgent && agent !== 'shell' && { reviewAgent }),
        ...(profile && { profile: profile.id }),
        ...(hidden && (teamId || repoTeam) !== 'personal' && { hidden }),
        teamId: teamId || undefined,
        ...(ticket && { ticket: ticket.identifier, startTicket })
      })
      if (ticket) {
        localStorage.setItem('agentdeck.startTicket', String(startTicket))
        rememberTicketRepo(ticket, repo)
      }
      rememberRepo(repo)
      const extra = queued.split('\n').map((l) => l.trim()).filter(Boolean)
      if (extra.length && agent !== 'shell') {
        await window.api.setSettings({ maxParallel: parallel ? atOnce : 1 })
        const chosen = model.trim() || defaults[agent]
        await window.api.queueAdd(extra.map((l) => ({ repo: s.repo, agent, ...(chosen && { model: chosen }), ...(profile && { profile: profile.id }), title: l.slice(0, 120), prompt: l })))
      }
      if (check.trim() !== (checks[repo] ?? '')) void window.api.setSettings({ repoCheck: { ...checks, [repo]: check.trim() } })
      if (setup.trim() !== (setups[repo] ?? '')) void window.api.setSettings({ repoSetup: { ...setups, [repo]: setup.trim() } })
      localStorage.setItem('agentdeck.agent', agent)
      localStorage.setItem('agentdeck.profile', profileId)
      onCreated(s)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="modal-bg" {...backdrop(onClose, !!(title.trim() || queued.trim() || from.trim()))}>
      <form
        ref={dialog}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="New session"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <h2>New session</h2>
        <p className="modal-sub">One agent, working on its own branch of your project.</p>
        <div className="tabs" role="group" aria-label="What to start">
          <button type="button" className="on" aria-pressed="true"><Icon name="terminal" size={14} />One session</button>
          <button type="button" aria-pressed="false" onClick={() => onPlan({ repo, agent, model: model.trim(), profile: profile?.id, text: title, solo: true })}><Icon name="list" size={14} />Several tasks</button>
          {sources.length > 0 && <button type="button" aria-pressed="false" onClick={() => setChoosing(true)}><Icon name="ticket" size={14} />From a ticket</button>}
        </div>
        <section className="form-step" aria-label="Where">
          <h3>Where</h3>
        <label htmlFor="ns-repo">Project</label>
        <ProjectPicker id="ns-repo" value={repo} projects={projects} recent={recentRepos()} teamId={teamId} onChange={setRepo} onProjects={loadProjects} />
        <ContextNote teamId={teamId} repo={repo} />
        </section>
        <section className="form-step" aria-label="What">
          <h3>What</h3>
        <label htmlFor="ns-task">
          Name it <span className="optional">optional · you can rename it later</span>
        </label>
        <input id="ns-task" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={ticket ? 'Session name' : 'e.g. Fix login redirect'} />
        {sources.length > 0 ? (
          <>
            <label>Ticket <span className="optional">optional · the agent starts with it</span></label>
            {ticket ? (
              <div className="ticket picked">
                <Icon name="ticket" size={15} className="accent" />
                <span className="mono">{ticket.identifier}</span>
                <span className="ticket-title">{ticket.title}</span>
                <button type="button" className="ghost" onClick={() => setChoosing(true)}>Change</button>
                <button type="button" className="ghost" onClick={() => (setTicket(null), setTitle(''))}>Remove</button>
              </div>
            ) : (
              <button type="button" onClick={() => setChoosing(true)}><Icon name="ticket" size={14} /> Choose a ticket or issue…</button>
            )}
            {ticket && !isIssue(ticket) && ticket.stateType !== 'started' && (
              <label className="check-row">
                <input type="checkbox" checked={startTicket} onChange={(e) => setStartTicket(e.target.checked)} />
                Move it to In Progress in Linear
              </label>
            )}
          </>
        ) : (
          <div className="setting-hint">Connect GitHub or Linear in Settings → Connections to start from a ticket or issue.</div>
        )}
        {choosing && (
          <TicketBrowser
            sources={sources}
            onConnect={onConnect}
            sessions={sessions}
            onClose={() => setChoosing(false)}
            onOpenSession={onOpenSession}
            onStart={(i) => (setTicket(i), setTitle(`${i.identifier} ${i.title}`), setChoosing(false))}
          />
        )}
        </section>
        <section className="form-step" aria-label="Who">
          <h3>Who</h3>
        <label htmlFor="ns-agent">Agent</label>
        <div className="row field-row">
          <select id="ns-agent" value={agent} title={installed?.[agent] ?? undefined} onChange={(e) => setAgent(e.target.value as AgentId)}>
            {(Object.keys(AGENTS) as AgentId[]).map((a) => (
              <option key={a} value={a} disabled={installed !== null && !installed[a]}>
                {AGENTS[a].label}
                {favorite === a ? ' ★' : ''}
                {installed !== null && !installed[a] ? ' (not installed)' : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`fav ${favorite === agent ? 'on' : ''}`}
            aria-pressed={favorite === agent}
            title={favorite === agent ? 'Your default agent. Click to stop defaulting to it.' : 'Start new sessions with this agent'}
            onClick={() => void saveDefaults({ favoriteAgent: favorite === agent ? '' : agent })}
          >
            {favorite === agent ? '★ Default' : '☆ Make default'}
          </button>
        </div>
        {usesClaude(agent) && (
          <ProfilePicker id="ns-profile" profiles={profiles} value={profileId} onChange={setProfileId} onManage={onManageProfiles} />
        )}
        {agent !== 'shell' && myAgents.length > 0 && (
          <>
            <label htmlFor="ns-review">
              Your agent <span className="optional">optional · it checks the work before the session calls it done</span>
            </label>
            <select id="ns-review" value={reviewAgent} onChange={(e) => setReviewAgent(e.target.value)}>
              <option value="">{profile?.reviewer ? 'The profile’s reviewer' : 'None'}</option>
              {myAgents.map((a) => (
                <option key={a.id} value={a.id}>{a.title}</option>
              ))}
            </select>
            {(reviewAgent || profile?.reviewer) && <RivalModelTip claudeOnly />}
          </>
        )}
        </section>
        <details className="more-options" open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
          <summary>
            More options <span className="optional">sharing, remote control, branch, model, setup and check commands</span>
          </summary>
          <div className="more-body">
        {teams && teams.teams.length > 1 && (
          <>
            <label htmlFor="ns-team">Share with</label>
            <select id="ns-team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">Same team as last time (Personal for a new repository)</option>
              {teams.teams.map((t) => (
                <option key={t.id} value={t.id}>{t.id === 'personal' ? 'Nobody (Personal)' : t.name}</option>
              ))}
            </select>
          </>
        )}
        {(teamId || repoTeam) !== 'personal' && (
          <label className="check-row">
            <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
            Hide from teammates <span className="optional">they don't see this session; team lessons still apply</span>
          </label>
        )}
        {agent === 'claude' && (
          <div className="remote-row">
            <label className="check-row">
              <input type="checkbox" checked={remote} onChange={(e) => setRemote(e.target.checked)} />
              Remote control <span className="optional">steer it from claude.ai or your phone</span>
            </label>
            <label className="check-row">
              <input type="checkbox" checked={remoteDefault} onChange={(e) => (e.target.checked && setRemote(true), void saveDefaults({ remoteControlDefault: e.target.checked }))} />
              Turn it on for every new session
            </label>
          </div>
        )}
          <label htmlFor="ns-from">
            Start from a branch or pull request <span className="optional">optional · a name, #12 or a link</span>
          </label>
          <input id="ns-from" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="Leave empty for a new branch" list="ns-branches" />
          <datalist id="ns-branches">
            {branches.map((b) => <option key={b} value={b} />)}
          </datalist>
          {!from.trim() && branches.length > 0 && (
            <>
              <label htmlFor="ns-base">New branch starts from</label>
              <select id="ns-base" value={base} onChange={(e) => setBase(e.target.value)}>
                {branches.map((b) => <option key={b}>{b}</option>)}
              </select>
            </>
          )}
          {agent !== 'shell' && (
            <>
              <label htmlFor="ns-model">
                Model <span className="optional">{agent === 'ollama' ? 'one Ollama has pulled' : agent === 'atomic' ? 'one you have in Atomic Chat, empty is the newest' : `optional · empty is ${AGENTS[agent].label}'s default`}</span>
              </label>
              <div className="row field-row">
                <input
                  id="ns-model"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  list="ns-models"
                  placeholder={usesLocalModel(agent) ? 'qwen3-coder' : agent === 'claude' ? 'Default (or opus, sonnet, a model id)' : 'Default (or a model name)'}
                  spellCheck={false}
                />
                <datalist id="ns-models">
                  {models.map((m) => <option key={m} value={m} />)}
                </datalist>
                <button
                  type="button"
                  className={`fav ${(defaults[agent] ?? '') === model.trim() && model.trim() ? 'on' : ''}`}
                  disabled={!!model.trim() && !/^[\w.:/@-]{1,100}$/.test(model.trim())}
                  title={`Use this model for new ${AGENTS[agent].label} sessions`}
                  onClick={() => void saveDefaults({ agentModels: { ...defaults, [agent]: model.trim() } })}
                >
                  {(defaults[agent] ?? '') === model.trim() && model.trim() ? '★ Default' : '☆ Make default'}
                </button>
              </div>
              {agent === 'atomic' && installed?.atomic && models.length === 0 && (
                <div className="muted">No model found. Download one in Atomic Chat.</div>
              )}
              {agent === 'ollama' && installed?.ollama && models.length === 0 && (
                <div className="muted">Ollama is not running or has no models. Start it, then: <code>ollama pull qwen3-coder</code></div>
              )}
            </>
          )}
          <label htmlFor="ns-setup">
            Setup command <span className="optional">optional · runs in the new worktree before the agent, remembered for this repository</span>
          </label>
          <input id="ns-setup" value={setup} onChange={(e) => setSetup(e.target.value)} placeholder="npm install" spellCheck={false} />
          <div className="muted">Ignored files such as <code>.env</code> are copied when the repository lists them in <code>.worktreeinclude</code>.</div>
          <label htmlFor="ns-check">
            Done means <span className="optional">optional · a command the work must pass, such as npm test; failures go back to the agent</span>
          </label>
          <input id="ns-check" value={check} onChange={(e) => setCheck(e.target.value)} placeholder="npm run check" spellCheck={false} />
          </div>
        </details>
        {agent !== 'shell' && (
          <details className="more-options">
            <summary>
              Queue work <span className="optional">optional · more tasks for this project, run after you create</span>
            </summary>
            <div className="more-body">
              <label htmlFor="ns-queue">Tasks <span className="optional">one per line</span></label>
              <textarea id="ns-queue" rows={3} value={queued} onChange={(e) => setQueued(e.target.value)} />
              <label className="check-row">
                <input type="checkbox" checked={parallel} onChange={(e) => setParallel(e.target.checked)} />
                Run in parallel
              </label>
              <button type="button" className="fit" disabled={!repo} onClick={() => onPlan({ repo, agent, model: model.trim(), profile: profile?.id, text: queued })}>Plan it with teammates…</button>
            </div>
          </details>
        )}
        {error && <div className="error">{error}</div>}
        <div className="row end">
          {!repo && <span className="form-hint">Choose a project to start.</span>}
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!repo || !base || busy || (installed !== null && !installed[agent])}>{busy ? 'Starting…' : 'Start session'}</button>
        </div>
      </form>
    </div>
  )
}


/**
 * Puts the settings on <html> for the CSS (theme, reduced motion, contrast, focus rings) and on the terminals. "System"
 * theme follows the OS live: the main process sets nativeTheme, which drives prefers-color-scheme here.
 */
export function useAppearance(settings: Settings | null): void {
  useEffect(() => {
    if (!settings) return
    const root = document.documentElement
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const paint = () => {
      const light = settings.theme === 'light' || (settings.theme === 'system' && !media.matches)
      root.dataset.theme = light ? 'light' : 'dark'
      root.dataset.look = settings.look
      // Solid looks colour the terminal like their panels; read it back once the attributes have applied.
      setTerminalTheme(light, settings.look === 'glass' ? undefined : getComputedStyle(root).getPropertyValue('--term-bg').trim() || undefined)
    }
    paint()
    root.dataset.motion = settings.reduceMotion === 'on' ? 'reduce' : ''
    root.dataset.contrast = settings.contrast
    root.dataset.focus = settings.focusRings ? 'always' : ''
    media.addEventListener('change', paint)
    return () => media.removeEventListener('change', paint)
  }, [settings])
}
