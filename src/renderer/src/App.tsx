import { ReviewBadge, useReviewCount } from './Review'
import { NextStep, PrChip } from './Branch'
import { NewLessons } from './NewLessons'
import { Changes } from './Changes'
import type { Prefill } from './AddTasks'
import { ProjectPicker } from './ProjectPicker'
import { Resizer, useSidebarWidth } from './Resizer'
import { Queue } from './Queue'
import { warningCount, WorkNotices } from './WorkNotices'
import { SetupCheck } from './Setup'
import { SubAgents } from './SubAgents'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { nextForYou } from '../../shared/next'
import { AGENTS, usesClaude, usesLocalModel, STATE_LABEL, WAIT_REASON, needsYou, sessionState, type AgentId, type Ticket, type Presence, type GithubStatus, type Project, type Session, type Settings, type TeamsView } from '../../shared/types'
import { disposeTerminal, getTerminal, setTerminalTheme } from './terminals'
import { Dashboard } from './Dashboard'
import { hasAwayNews, useAway } from './Away'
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
import { HelpReport, HelpView, useHelp } from './Help'
import { ContextNote } from './InitialContext'
import { SettingsDialog } from './SettingsDialog'
import { LearningDialog } from './LearningDialog'
import { backdrop } from './backdrop'
import { modalOpen, useDialog } from './dialog'
import { useDiscard } from './Discard'
import { cleanError } from './errors'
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
type View = 'sessions' | 'overview' | 'tools' | 'help'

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
    // Resolved sessions go last; the shortcuts follow the same order.
    for (const p of projects.values()) p.sessions.sort((a, b) => Number(!!a.resolved) - Number(!!b.resolved))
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
  const help = useHelp()
  // Counted, so asking for the same team again goes back to it.
  const [helpAsk, setHelpAsk] = useState<{ team?: string; n: number }>({ n: 0 })
  const [teammates, setTeammates] = useState<Presence[]>([])
  const [collapsed, setCollapsed] = useState(loadCollapsed)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  useEffect(() => {
    void window.api.settings().then((r) => setSettings(r.settings), () => {})
    return window.api.onSettings(setSettings)
  }, [])
  useAppearance(settings)
  const openRef = useRef<(id: string) => void>(() => {})
  const stepRef = useRef<(by: number) => void>(() => {})
  const nextRef = useRef<() => void>(() => {})
  const helpRef = useRef<(c: { id?: string; team?: string }) => void>(() => {})
  // A notification about help goes to the session doing it, which shows the report; else to the Help screen.
  helpRef.current = (c) => {
    const doing = c.id ? sessions.find((s) => s.help?.request === c.id) : undefined
    if (doing) return openRef.current(doing.id)
    setHelpAsk((was) => ({ team: c.team, n: was.n + 1 }))
    setView('help')
  }
  // The app menu and the menu bar / tray icon.
  useEffect(
    () =>
      window.api.onCommand((c) => {
        // A dialog is modal: the menu does not stack another on it, or act on what is behind it.
        const modal = modalOpen()
        if (modal && ['new-session', 'tickets', 'add-tasks', 'teams', 'settings', 'search', 'notifications', 'step-session', 'next-for-you'].includes(c.type)) return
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
        else if (c.type === 'tickets') setBrowsing(true)
        else if (c.type === 'overview') setPanel(true)
        else if (c.type === 'toggle-overview') toggleOverview()
        else if (c.type === 'tools') setView('tools')
        else if (c.type === 'agents') openTools('agents')
        else if (c.type === 'review') openTools('review')
        else if (c.type === 'sessions') setView('sessions')
        else if (c.type === 'settings') (setSettingsTab(c.tab), setShowSettings(true))
        else if (c.type === 'teams') setShowTeam(true)
        else if (c.type === 'add-tasks') (setView('sessions'), setPlan({ repo: '', agent: 'claude', model: '', text: '', solo: true }))
        else if (c.type === 'notifications') window.dispatchEvent(new Event('agentdeck:notifications'))
        else if (c.type === 'search') {
          const box = document.querySelector<HTMLInputElement>('.side-search input')
          box?.focus()
          box?.select()
        } else if (c.type === 'step-session') stepRef.current(c.by)
        else if (c.type === 'next-for-you') nextRef.current()
        else if (c.type === 'open-plan') (setView('sessions'), setOpenPlan(c.key))
        else if (c.type === 'help') helpRef.current(c)
      }),
    []
  )
  const [view, setViewState] = useState<View>(() => {
    const v = localStorage.getItem('agentdeck.view')
    return v === 'overview' || v === 'tools' || v === 'help' ? v : 'sessions'
  })
  const setView = (v: View) => {
    localStorage.setItem('agentdeck.view', v)
    setViewState(v)
  }
  // The Overview beside your sessions; 'overview' as a view is the same thing expanded to the whole window.
  const [awaySince, awayDone] = useAway()
  const away = { since: awaySince, done: awayDone }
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
  const [toolsAsk, setToolsAsk] = useState<{ tab: ToolsTab; n: number }>({ tab: 'review', n: 0 })
  const openTools = (tab: ToolsTab) => {
    setToolsAsk((was) => ({ tab, n: was.n + 1 }))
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
    // Answers can arrive out of order when a server is slow: an older one never replaces a newer one.
    let turn = 0
    let teamsAt = 0
    let matesAt = 0
    const load = () => {
      const mine = ++turn
      void window.api.teams().then((v) => mine > teamsAt && ((teamsAt = mine), setTeams(v)), () => {})
      void window.api.teamPresence().then((v) => mine > matesAt && ((matesAt = mine), setTeammates(v)), () => {})
    }
    load()
    const t = setInterval(load, 10_000)
    return () => ((teamsAt = matesAt = Infinity), clearInterval(t))
  }, [showTeam, teamSettingsId])

  useEffect(() => {
    void window.api.listSessions().then((list) => {
      setSessions(list)
      setActiveId((cur) => cur ?? list[0]?.id ?? null)
    }, () => {})
    return window.api.onSessions(setSessions)
  }, [])

  // Cmd+N new session, Cmd+1..9 jump to a session.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(isMac ? e.metaKey : e.ctrlKey) || modalOpen()) return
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
  // Help stays for a team out of reach only where it was on: the list then still names it, with what went wrong.
  const helpAway = offline.filter((t) => help.teams.some((h) => h.id === t.id))
  const pending = teams?.teams.reduce((n, t) => n + t.pending, 0) ?? 0

  const active = sessions.find((s) => s.id === activeId) ?? sessions[0] ?? null
  useEffect(() => {
    if (active && active.id !== activeId) setActiveId(active.id)
  }, [active, activeId])
  const waiting = sessions.filter(needsYou).length
  nextRef.current = () => {
    const to = nextForYou(sessions, view === 'sessions' ? ((splitId && rightFocused ? splitId : active?.id) ?? null) : null)
    if (to) openSession(to)
  }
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
  const [settingsTab, setSettingsTab] = useState<'connections' | 'general' | 'data' | 'updates'>()
  // New session is gone, with the ticket and team it was opened for: the next one starts clean.
  const closeNew = () => (setShowNew(false), setNewTeam(undefined), setStartOn(null))
  // An error to show in a session that was just started.
  const [startError, setStartError] = useState<{ id: string; text: string } | null>(null)
  const connect = () => (setBrowsing(false), closeNew(), setSettingsTab('connections'), setShowSettings(true))
  const [startOn, setStartOn] = useState<Ticket | null>(null)
  // Again after Settings closes: that is where Linear is connected.
  useEffect(() => void window.api.linearStatus()?.then((s) => setLinear(!!s?.connected), () => {}), [showSettings])
  const [github, setGithub] = useState<GithubStatus | null>(null)
  // Again after the New session dialog closes: you may have connected from its Clone panel.
  useEffect(() => void window.api.githubStatus()?.then(setGithub, () => {}), [showNew])
  const split = splitId && splitId !== active?.id ? (sessions.find((s) => s.id === splitId) ?? null) : null
  // The menu bar's Session menu acts on the session in front of you: the focused half of a split, none outside Sessions.
  const shownId = view !== 'sessions' ? null : ((split && rightFocused ? split.id : active?.id) ?? null)
  // The selected session is never out of sight in a long list.
  // void: newer Chromium returns a promise here, which React would call as the effect's clean-up.
  useEffect(() => void document.querySelector('.tree .session.active')?.scrollIntoView?.({ block: 'nearest' }), [shownId])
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
          {waiting > 0 && (
            <button type="button" className="badge" title={`Go to the next session that needs you (${isMac ? '⇧⌘J' : 'Ctrl+Shift+J'})`} onClick={() => nextRef.current()}>
              {waiting} need{waiting === 1 ? 's' : ''} you
            </button>
          )}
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
          <button aria-current={view === 'sessions' ? 'page' : undefined} className={view === 'sessions' ? 'on' : ''} onClick={() => setView('sessions')} title="Sessions">
            <Icon name="terminal" size={14} />
            <span className="view-name">Sessions</span>
          </button>
          <button aria-pressed={panel || view === 'overview'} className={panel || view === 'overview' ? 'on' : ''} onClick={popped ? () => window.api.popOutOverview() : toggleOverview} title={`Show or hide the Overview (${MOD}0)`}>
            <Icon name="overview" size={14} />
            <span className="view-name">Overview</span>
            <ReviewBadge count={suggested} />
            {hasAwayNews(sessions, awaySince) && <span className="away-dot" aria-label="News from while you were away" />}
          </button>
          <button aria-current={view === 'tools' ? 'page' : undefined} className={view === 'tools' ? 'on' : ''} onClick={() => openTools('review')} title="Tools">
            <Icon name="tools" size={14} />
            <span className="view-name">Tools</span>
          </button>
          {(help.teams.length > 0 || helpAway.length > 0) && (
            <button aria-current={view === 'help' ? 'page' : undefined} className={view === 'help' ? 'on' : ''} onClick={() => setView('help')} title={help.count ? `Help: ${help.count} waiting for you` : 'Help'}>
              <Icon name="helping" size={14} />
              <span className="view-name">Help</span>
              {help.count > 0 && <span className="tab-badge">{help.count}</span>}
            </button>
          )}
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
                      <span className="tree-name" dir="auto">{team.name}</span>
                      {!team.ok && <span className="warn small-dot" role="img" aria-label="Offline" title="Offline">●</span>}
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
                    {team.id !== 'personal' && (
                      <button className="tree-settings" title={`${team.name} settings`} onClick={() => setTeamSettingsId(team.id)}>
                        <Icon name="gear" size={14} />
                      </button>
                    )}
                  </div>
                )}
                <div className={`tree-body ${teamOpen ? 'open' : ''}`}>
                  <div className="tree-inner">
                    {!team.ok ? <p className="tree-empty">Offline. Teammates’ sessions are not shown.</p> : team.projects.length === 0 && <p className="tree-empty">No sessions yet</p>}
                    {team.projects.map((p) => {
                      const key = `p:${team.id}:${p.key}`
                      const open = !collapsed.has(key)
                      const pWaiting = p.sessions.filter(needsYou).length
                      return (
                        <div key={p.key} className="tree-project">
                          <button className="disclosure project-head" aria-expanded={open} onClick={() => toggle(key)} title={p.key}>
                            <span className="chev">›</span>
                            <span className="tree-name" dir="auto">{p.name}</span>
                            <span className="count">{!open && pWaiting > 0 ? <span className="badge">{pWaiting}</span> : p.sessions.length + p.teammates.length}</span>
                          </button>
                          <div className={`tree-body ${open ? 'open' : ''}`}>
                            <div className="tree-inner">
                              {p.sessions.map((s) => (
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
                                  <span className={`dot ${sessionState(s)}`} aria-hidden="true" />
                                  <span className="session-title" dir="auto">{s.title}</span>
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
                                  <span className="session-sub">
                                    <span className={`state-word ${sessionState(s)}`}>{STATE_LABEL[sessionState(s)]}</span>
                                    <span className="agent"> · {AGENTS[s.agent].label}</span>
                                  </span>
                                </button>
                              ))}
                              {p.teammates.map((m) => (
                                <div
                                  key={m.id}
                                  className="session teammate"
                                  title={`${m.user} · ${m.machine}${m.tickets?.length ? ` · ${m.tickets.join(', ')}` : ''}${m.branch ? ` · ${m.branch}` : ''}${m.agent in AGENTS ? ` · ${AGENTS[m.agent].label}` : ''}${m.model ? ` · ${m.model}` : ''}${m.reason && WAIT_REASON[m.reason] ? ` · ${WAIT_REASON[m.reason]}` : ''}`}
                                >
                                  <span className={`dot ${m.status}`} aria-hidden="true" />
                                  <span className="session-title" dir="auto">{m.title}</span>
                                  {m.machine.startsWith('remote') && <span className="remote-tag">remote</span>}
                                  {m.machine === 'Claude Code on the web' && <span className="remote-tag">web</span>}
                                  <span className="session-sub">
                                    {m.status === 'running' ? 'Working' : m.status === 'waiting' ? 'Waiting' : 'Stopped'}
                                    <span className="agent who"> · <bdi>{m.user}</bdi></span>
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
        <Queue compact sessions={sessions} onOpen={openSession} prefill={plan} onPrefilled={() => setPlan(null)} openPlan={openPlan} onPlanOpened={() => setOpenPlan('')} />
        <div className="footer">
        <button className="team-status" onClick={() => setShowTeam(true)} title={offline.map((t) => `${t.name}: ${t.error}`).join('\n') || 'Your teams'}>
          <span className={`dot ${offline.length ? 'waiting' : 'running static'}`} />
          <span className="team-text">
            {multiTeam ? `${teams!.teams.length - 1} team${teams!.teams.length > 2 ? 's' : ''}` : <><span>Local only</span><small className="muted">Add a team</small></>}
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
            else if (c.type === 'help') helpRef.current(c)
            else if (c.type === 'review') openTools('review')
            else if (c.type === 'settings') (setSettingsTab(c.tab), setShowSettings(true))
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
          <Dashboard onPlan={(key) => (setView('sessions'), setOpenPlan(key))} away={away} sessions={sessions} teammates={teammates} teams={teams} onOpen={openSession} onTools={() => openTools('ideas')} onReview={() => openTools('review')} />
        ) : view === 'help' ? (
          <HelpView loaded={help.loaded} failed={help.failed} offline={helpAway} teams={help.teams} reload={help.reload} setWaiting={help.setWaiting} team={helpAsk.team} asked={helpAsk.n} sessions={sessions} onOpen={openSession} />
        ) : view === 'tools' ? (
          <ToolsPanel tab={toolsAsk.tab} asked={toolsAsk.n} onAddTeam={() => setShowTeam(true)} />
        ) : active ? (
          <div className={`split ${split ? 'on' : ''}`}>
            <div className={`pane ${split && !rightFocused ? 'focused' : ''}`} onMouseDownCapture={() => setRightFocused(false)}>
              <SessionView
                key={active.id}
                session={active}
                help={help}
                action={pendingAction?.id === active.id ? pendingAction : undefined}
                onActionDone={() => setPendingAction(null)}
                startError={startError?.id === active.id ? startError.text : ''}
              />
            </div>
            {split && (
              <div className={`pane ${rightFocused ? 'focused' : ''}`} onMouseDownCapture={() => setRightFocused(true)}>
                <SessionView
                  key={split.id}
                  session={split}
                  help={help}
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
            <h1>Give an agent a task.</h1>
            <p>Each one works on its own branch of your project, so your files stay as they are until you take the changes.</p>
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
          <Dashboard onPlan={(key) => (setView('sessions'), setOpenPlan(key))} away={away} sessions={sessions} teammates={teammates} teams={teams} onOpen={openSession} onTools={() => openTools('ideas')} onReview={() => openTools('review')} />
        </aside>
      )}
      {(showTeam || teamSettingsId) && (
        <TeamDialog
          initial={teamSettingsId ? { name: 'team', id: teamSettingsId } : undefined}
          onClose={() => (setShowTeam(false), setTeamSettingsId(null))}
          onHelp={(team) => (setShowTeam(false), setTeamSettingsId(null), helpRef.current({ team }))}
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
          onOpenSession={(id) => (closeNew(), openSession(id))}
          onPlan={(p) => (closeNew(), setView('sessions'), setPlan(p))}
          onManageProfiles={() => (closeNew(), openTools('profiles'))}
          teams={teams}
          initialTeam={newTeam}
          onClose={closeNew}
          onCreated={(s, problem) => {
            closeNew()
            openSession(s.id)
            setStartError(problem?.text ? { id: s.id, text: problem.text } : null)
            if (problem?.tasks) setPlan(problem.tasks)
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
  pressed,
  disabled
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
  disabled?: boolean
}) {
  return (
    <button
      className={`act ${className ?? ''} ${on ? 'on' : ''}`}
      onClick={onClick}
      disabled={disabled}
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
  help,
  action,
  onActionDone,
  onCloseSplit,
  startError = ''
}: {
  session: Session
  help: ReturnType<typeof useHelp>
  action?: { action: 'rename' | 'learning' | 'changes'; n: number }
  onActionDone?: () => void
  onCloseSplit?: () => void
  /** What went wrong right after it was started. */
  startError?: string
}) {
  const [tab, setTab] = useState<'terminal' | 'changes'>('terminal')
  const [renaming, setRenaming] = useState(false)
  const [error, setError] = useState(startError)
  useEffect(() => void (startError && setError(startError)), [startError])
  // What works takes the last error away.
  const run = (p: Promise<unknown>) => p.then(() => setError(''), (e) => setError(cleanError(e)))
  const [resuming, setResuming] = useState(false)
  const resume = () => {
    if (resuming) return
    setResuming(true)
    void run(window.api.restart(session.id)).then(() => setResuming(false))
  }

  const [learning, setLearning] = useState(false)
  const saveLearning = () => setLearning(true)

  // From the sidebar's right-click menu.
  useEffect(() => {
    if (!action) return
    if (action.action === 'rename') setRenaming(true)
    else if (action.action === 'changes') setTab((t) => (t === 'changes' ? 'terminal' : 'changes'))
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
              dir="auto"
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
              dir="auto"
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
          <Act icon="terminal" label="Terminal" title={`Terminal (${shortcut('D')} switches)`} role="tab" on={tab === 'terminal'} onClick={() => setTab('terminal')} />
          <Act icon="changes" label="Changes" title={`Changes (${shortcut('D')} switches)`} role="tab" on={tab === 'changes'} onClick={() => setTab('changes')} />
        </div>
        {/* The everyday three. Everything else is under More and in the Session menu, each with its shortcut. */}
        <div className="actions">
          {session.status === 'exited' && (
            <Act icon="play" label="Resume" title={`Resume (${shortcut('Enter')})`} disabled={resuming} onClick={resume} />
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
      {error && (
        <div className="error with-dismiss" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')}>Dismiss</button>
        </div>
      )}
      <div className="term-wrap" style={{ display: tab === 'terminal' ? 'flex' : 'none' }}>
        <TerminalPane id={session.id} visible={tab === 'terminal'} />
        <StoppedNotice session={session} busy={resuming} onResume={resume} />
      </div>
      {session.help && <HelpReport session={session} teams={help.teams} reload={help.reload} setWaiting={help.setWaiting} />}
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
    if (!modalOpen()) term.focus()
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
        // Keys typed in an open dialog are not for the agent.
        if (!modalOpen()) term.focus()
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
  /** `problem`: what did not work after the session was started, and the tasks that were not queued. */
  onCreated: (s: Session, problem?: { text?: string; tasks?: Prefill }) => void
  onPlan: (p: Prefill) => void
  onManageProfiles: () => void
}) {
  // A first session asks for a project, a name and an agent; the rest appears once you have one.
  const first = sessions.length === 0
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
  const [startTicket, setStartTicket] = useState(localStorage.getItem('agentdeck.startTicket') !== 'false')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // About the chosen project; kept apart so it goes when you choose another.
  const [repoError, setRepoError] = useState('')
  const [installed, setInstalled] = useState<Record<AgentId, string | null> | null>(null)
  const [favorite, setFavorite] = useState<AgentId | ''>('')
  const [defaults, setDefaults] = useState<Settings['agentModels']>({})
  const [model, setModel] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [from, setFrom] = useState('')
  // A ticket's own name is not something you typed.
  const ticketName = ticket ? `${ticket.identifier} ${ticket.title}` : ''
  const typed = !!((title.trim() && title !== ticketName) || queued.trim() || from.trim())
  const { close, leave, ask } = useDiscard(typed, onClose, 'The session is not started and what you typed is not saved.')
  const dialog = useDialog(close)
  const [setups, setSetups] = useState<Settings['repoSetup']>({})
  const [setup, setSetup] = useState('')
  const [checks, setChecks] = useState<Settings['repoCheck']>({})
  const [check, setCheck] = useState('')
  const [remote, setRemote] = useState(false)
  const [hidden, setHidden] = useState(false)
  // Who this project is shared with when "Share with" is left alone.
  // null: not known yet.
  const [repoTeam, setRepoTeam] = useState<string | null>(null)
  useEffect(() => {
    let stale = false
    setRepoTeam(null)
    if (repo) void window.api.teamForRepo?.(repo).then((t) => !stale && setRepoTeam(t ?? 'personal'), () => {})
    return () => void (stale = true)
  }, [repo])
  const [remoteDefault, setRemoteDefault] = useState(false)
  const [more, setMore] = useState(false)
  const [projects, setProjects] = useState<Project[]>([])
  const loadProjects = () => void window.api.projects().then((p) => setProjects(p ?? []), () => {})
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
    }, (e) => setError(cleanError(e)))
  }, [])

  // A profile belongs to Claude Code (and Ollama, which runs it); a deleted one is forgotten.
  const profile = usesClaude(agent) ? profiles.find((p) => p.id === profileId) : undefined

  // The models to offer, and the agent's default model.
  // One you typed stays until you pick another agent, or a profile that has its own.
  const [ownModel, setOwnModel] = useState(false)
  useEffect(() => {
    setOwnModel(false)
    setModel(profile?.model || defaults[agent] || '')
  }, [agent])
  useEffect(() => {
    if (!ownModel && !profile?.model) setModel((cur) => defaults[agent] || (usesLocalModel(agent) ? cur : ''))
  }, [defaults])
  useEffect(() => {
    let stale = false
    setModels([])
    if (agent !== 'shell')
      void window.api.models(agent).then((m) => {
        if (stale) return
        setModels(m)
        if (usesLocalModel(agent)) setModel((cur) => cur || m[0] || '')
      }, () => {})
    return () => void (stale = true)
  }, [agent])
  useEffect(() => {
    if (profile?.model) (setModel(profile.model), setOwnModel(false))
    else setModel((cur) => (profiles.some((p) => p.model && p.model === cur) ? (defaults[agent] ?? '') : cur))
  }, [profile?.id])

  const saveDefaults = async (patch: Partial<Settings>) => {
    try {
      const r = await window.api.setSettings(patch)
      setFavorite(r.favoriteAgent)
      setRemoteDefault(r.remoteControlDefault)
      setDefaults(r.agentModels)
    } catch (e) {
      setError(cleanError(e))
    }
  }

  useEffect(() => {
    if (!repo) return
    let stale = false
    setRepoError('')
    window.api
      .listBranches(repo)
      .then((b) => {
        if (stale) return
        setBranches(b)
        setBase((cur) => (b.includes(cur) ? cur : b.includes('main') ? 'main' : b[0] ?? ''))
        setRepoError(b.length ? '' : 'This repository has no commits yet. Make a first commit, then start a session.')
      })
      .catch((e) => {
        if (stale) return
        setBranches([])
        setBase('')
        const why = cleanError(e)
        setRepoError(why.includes('detached HEAD') ? why : 'This folder is not a git repository. Choose another, or make a project with New.')
      })
    return () => void (stale = true)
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
    if (busy) return
    setBusy(true)
    setError('')
    let s: Session
    try {
      s = await window.api.createSession({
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
    } catch (e) {
      setError(cleanError(e))
      setBusy(false)
      return
    }
    // The session runs now: whatever fails from here on is reported there, never by starting it again.
    if (ticket) {
      localStorage.setItem('agentdeck.startTicket', String(startTicket))
      rememberTicketRepo(ticket, repo)
    }
    rememberRepo(repo)
    localStorage.setItem('agentdeck.agent', agent)
    localStorage.setItem('agentdeck.profile', profileId)
    const problem: { text?: string; tasks?: Prefill } = {}
    const extra = queued.split('\n').map((l) => l.trim()).filter(Boolean)
    if (extra.length && agent !== 'shell')
      try {
        await window.api.setSettings({ maxParallel: parallel ? atOnce : 1 })
        const chosen = model.trim() || defaults[agent]
        await window.api.queueAdd(extra.map((l) => ({ repo: s.repo, agent, ...(chosen && { model: chosen }), ...(profile && { profile: profile.id }), title: l.slice(0, 120), prompt: l })))
      } catch (e) {
        problem.tasks = { repo, agent, model: model.trim(), profile: profile?.id, text: queued, solo: true, error: `The session was started, but these tasks were not queued: ${cleanError(e)}` }
      }
    try {
      if (check.trim() !== (checks[repo] ?? '')) await window.api.setSettings({ repoCheck: { ...checks, [repo]: check.trim() } })
      if (setup.trim() !== (setups[repo] ?? '')) await window.api.setSettings({ repoSetup: { ...setups, [repo]: setup.trim() } })
    } catch (e) {
      problem.text = `The setup and check commands were not remembered for next time: ${cleanError(e)}`
    }
    onCreated(s, problem)
  }

  return (
    <div className="modal-bg" {...backdrop(onClose, typed || !!title.trim())}>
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
          <button type="button" aria-pressed="false" onClick={() => onPlan({ repo, agent, model: model.trim(), profile: profile?.id, text: [title.trim(), queued.trim()].filter(Boolean).join('\n'), solo: true })}><Icon name="list" size={14} />Several tasks</button>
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
        <input id="ns-task" dir="auto" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={ticket ? 'Session name' : 'e.g. Fix login redirect'} />
        {sources.length > 0 ? (
          <>
            <label>Ticket <span className="optional">optional · the agent starts with it</span></label>
            {ticket ? (
              <div className="ticket picked">
                <Icon name="ticket" size={15} className="accent" />
                <span className="mono">{ticket.identifier}</span>
                <span className="ticket-title" dir="auto">{ticket.title}</span>
                <button type="button" className="ghost" onClick={() => setChoosing(true)}>Change</button>
                <button type="button" className="ghost" onClick={() => (setTicket(null), title === ticketName && setTitle(''))}>Remove</button>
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
          !first && <div className="setting-hint">Connect GitHub or Linear in Settings → Connections to start from a ticket or issue.</div>
        )}
        {choosing && (
          <TicketBrowser
            sources={sources}
            onConnect={() => (setChoosing(false), leave(onConnect))}
            sessions={sessions}
            // Queued from here, and nothing else typed: there is no session left to start.
            onClose={(queued) => (setChoosing(false), queued && !typed && !ticket && onClose())}
            onOpenSession={(id) => (setChoosing(false), leave(() => onOpenSession(id)))}
            onStart={(i) => (setTicket(i), (!title.trim() || title === ticketName) && setTitle(`${i.identifier} ${i.title}`), setChoosing(false))}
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
        {usesClaude(agent) && !(first && !profiles.length) && (
          <ProfilePicker id="ns-profile" profiles={profiles} value={profileId} onChange={setProfileId} onManage={() => leave(onManageProfiles)} />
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
              <option value="">{repoTeam === null ? 'As last time' : repoTeam === 'personal' ? 'Nobody, unless you choose a team' : `As last time: ${teams.teams.find((t) => t.id === repoTeam)?.name ?? 'the same team'}`}</option>
              {teams.teams.map((t) => (
                <option key={t.id} value={t.id}>{t.id === 'personal' ? 'Nobody (Personal)' : t.name}</option>
              ))}
            </select>
          </>
        )}
        {(teamId || repoTeam || 'personal') !== 'personal' && (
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
                  onChange={(e) => (setModel(e.target.value), setOwnModel(true))}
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
        {agent !== 'shell' && !first && (
          <details className="more-options">
            <summary>
              Queue work <span className="optional">optional · more tasks for this project, run after you create</span>
            </summary>
            <div className="more-body">
              <label htmlFor="ns-queue">Tasks <span className="optional">one per line</span></label>
              <textarea id="ns-queue" dir="auto" rows={3} value={queued} onChange={(e) => setQueued(e.target.value)} />
              <label className="check-row">
                <input type="checkbox" checked={parallel} onChange={(e) => setParallel(e.target.checked)} />
                Run in parallel
              </label>
              <button type="button" className="fit" disabled={!repo} onClick={() => onPlan({ repo, agent, model: model.trim(), profile: profile?.id, text: queued })}>Plan it with teammates…</button>
            </div>
          </details>
        )}
        {(error || repoError) && <div className="error" role="alert">{error || repoError}</div>}
        <div className="row end">
          {!repo && <span className="form-hint">Choose a project to start.</span>}
          <button type="button" onClick={close}>Cancel</button>
          <button className="primary" disabled={!repo || !base || busy || (installed !== null && !installed[agent])}>{busy ? 'Starting…' : 'Start session'}</button>
        </div>
        {ask}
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
