import { useEffect, useState } from 'react'
import { Icon } from './Icon'
import type { AtomicChat, Project } from '../../shared/types'

/** Overview → Atomic Chat: your conversations in that app, and which project each belongs to. */
export function AtomicPanel({ chats, onChange, hasTeam, now }: { chats: AtomicChat[]; onChange: (chats: AtomicChat[]) => void; hasTeam: boolean; now: number }) {
  const [projects, setProjects] = useState<Project[]>([])
  const [share, setShare] = useState(false)
  useEffect(() => {
    void window.api.projects().then(setProjects)
    void window.api.settings().then((r) => setShare(r.settings.atomicShare))
  }, [])

  const assign = (id: string, value: string) => void window.api.atomicAssign(id, value === 'auto' ? null : value === 'none' ? '' : value).then(onChange)

  return (
    <section className="panel">
      <header>
        <div className="panel-head">
          <h2>
            <Icon name="users" size={15} />
            Atomic Chat
          </h2>
          <span className="muted">Your conversations this week. A project puts one on the board and into Build from past work</span>
        </div>
        {hasTeam && (
          <label className="atomic-share">
            <input
              type="checkbox"
              checked={share}
              onChange={(e) => {
                setShare(e.target.checked)
                void window.api.setSettings({ atomicShare: e.target.checked })
              }}
            />
            Show my team that I'm working in Atomic Chat (never the titles)
          </label>
        )}
      </header>
      <div className="panel-body">
        {chats.slice(0, 8).map((c) => (
          <div key={c.id} className="row-item static">
            <span className={`dot ${c.status === 'running' ? 'running' : ''}`} />
            <span className="row-main">
              <strong>{c.title}</strong>
              <span className="muted">
                {c.status === 'running' ? 'Answering' : since(c.at, now)}
                {c.model && ` · ${c.model.split('/').pop()}`}
              </span>
            </span>
            <select
              className="atomic-project"
              aria-label={`Project of ${c.title}`}
              value={c.ignored ? 'none' : (c.path ?? '')}
              onChange={(e) => assign(c.id, e.target.value)}
            >
              <option value="" disabled>
                Choose a project…
              </option>
              {projects.map((p) => (
                <option key={p.path} value={p.path}>
                  {p.name}
                </option>
              ))}
              <option value="none">Not a project</option>
              {!c.auto && (c.path || c.ignored) && <option value="auto">Forget my choice</option>}
            </select>
          </div>
        ))}
      </div>
    </section>
  )
}

function since(at: number, now: number): string {
  const m = Math.max(0, Math.round((now - at) / 60_000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  if (m < 24 * 60) return `${Math.round(m / 60)} h ago`
  return `${Math.round(m / (24 * 60))} d ago`
}
