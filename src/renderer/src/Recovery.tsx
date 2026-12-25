import { useEffect, useState } from 'react'
import type { Recovery } from '../../shared/types'
import { Icon } from './Icon'

/** Settings → General → Recovery: sessions that went missing, and work that Archive removed. */
export function RecoverySection() {
  const [state, setState] = useState<Recovery | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const load = () => window.api.recovery().then(setState, (e: Error) => setNote(e.message))
  useEffect(() => void load(), [])

  const run = async (work: () => Promise<string>) => {
    setBusy(true)
    setNote('')
    try {
      setNote(await work())
      await load()
    } catch (e) {
      setNote((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
    setBusy(false)
  }
  const lost = state?.lost ?? []

  return (
    <section aria-labelledby="s-recovery">
      <h3 id="s-recovery">
        <Icon name="restart" size={15} />
        Recovery
      </h3>
      <div className="setting">
        <div className="setting-text">
          <span className="setting-label">{lost.length ? `${lost.length} lost session${lost.length === 1 ? '' : 's'} found` : 'No lost sessions'}</span>
          <span className="setting-hint">{lost.length ? lost.map((l) => `${l.title} (${l.branch})`).join(', ') : 'A worktree that no session points at shows up here.'}</span>
        </div>
        <button type="button" disabled={busy || !lost.length} onClick={() => void run(async () => `Brought back ${await window.api.recoverSessions()}. Press Resume on each.`)}>
          Bring back
        </button>
      </div>
      {(state?.archived ?? []).slice(0, 10).map((a) => (
        <div className="setting" key={a.id}>
          <div className="setting-text">
            <span className="setting-label">{a.title}</span>
            <span className="setting-hint">
              Archived {new Date(a.at).toLocaleDateString()} · {a.files ? `${a.files} uncommitted file${a.files === 1 ? '' : 's'}` : 'commits'} · {a.repo.split(/[\\/]/).pop()}
            </span>
          </div>
          <button type="button" disabled={busy} onClick={() => void run(async () => `Restored to branch ${await window.api.restoreArchived(a.id)}. Start a session from that branch.`)}>
            Restore
          </button>
        </div>
      ))}
      {note && <p className="setting-hint section-hint" role="status">{note}</p>}
    </section>
  )
}
