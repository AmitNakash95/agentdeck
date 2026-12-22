import { useEffect, useState } from 'react'
import type { Presence, Session, Settings, TeamsView } from '../../shared/types'
import { useAppearance } from './App'
import { Dashboard } from './Dashboard'

/** The Overview in its own window, for a second screen. Clicking something shows it in the main window. */
export function OverviewWindow() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [teams, setTeams] = useState<TeamsView | null>(null)
  const [teammates, setTeammates] = useState<Presence[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)
  useAppearance(settings)
  useEffect(() => {
    void window.api.settings().then((r) => setSettings(r.settings))
    return window.api.onSettings(setSettings)
  }, [])
  useEffect(() => {
    void window.api.listSessions().then(setSessions)
    return window.api.onSessions(setSessions)
  }, [])
  useEffect(() => {
    const load = () => (void window.api.teams().then(setTeams), void window.api.teamPresence().then(setTeammates))
    load()
    const t = setInterval(load, 10_000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="popout">
      <main className="main">
        <Dashboard
          sessions={sessions}
          teammates={teammates}
          teams={teams}
          onOpen={(id) => window.api.showInMain({ type: 'open-session', id })}
          onTools={() => window.api.showInMain({ type: 'tools' })}
          onReview={() => window.api.showInMain({ type: 'review' })}
        />
      </main>
    </div>
  )
}
