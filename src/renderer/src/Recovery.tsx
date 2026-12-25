import { Fragment, useEffect, useState } from 'react'
import type { Recovery } from '../../shared/types'
import { Icon } from './Icon'

/** Settings → General → Recovery: sessions that went missing, and work that Archive removed. */
export function RecoverySection() {
  const [state, setState] = useState<Recovery | null>(null)
  const [busy, setBusy] = useState(false)
  // What the last action did, shown under the row it came from ('lost', or an archive's id).
  const [note, setNote] = useState<{ at: string; text: string } | null>(null)
  const [all, setAll] = useState(false)
  const load = () => window.api.recovery().then(setState, (e: Error) => setNote({ at: 'lost', text: e.message }))
  useEffect(() => void load(), [])

  const run = async (at: string, work: () => Promise<string>) => {
    setBusy(true)
    setNote(null)
    try {
      setNote({ at, text: await work() })
      await load()
    } catch (e) {
      setNote({ at, text: (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
    }
    setBusy(false)
  }
  const lost = state?.lost ?? []
  const said = (at: string) => note?.at === at && <p className="setting-hint section-hint" role="status">{note.text}</p>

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
        <button type="button" disabled={busy || !lost.length} onClick={() => void run('lost', async () => `Brought back ${await window.api.recoverSessions()}. Press Resume on each.`)}>
          Bring back
        </button>
      </div>
      {said('lost')}
      {(state?.archived ?? []).slice(0, all ? undefined : 10).map((a) => (
        <Fragment key={a.id}>
          <div className="setting">
            <div className="setting-text">
              <span className="setting-label">{a.title}</span>
              <span className="setting-hint">
                Archived {new Date(a.at).toLocaleDateString()} · {a.files ? `${a.files} uncommitted file${a.files === 1 ? '' : 's'}` : 'commits'} · {a.repo.split(/[\\/]/).pop()}
              </span>
            </div>
            <button type="button" disabled={busy} onClick={() => void run(a.id, async () => `Restored to branch ${await window.api.restoreArchived(a.id)}. Start a session from that branch.`)}>
              Restore
            </button>
          </div>
          {said(a.id)}
        </Fragment>
      ))}
      {!all && (state?.archived.length ?? 0) > 10 && (
        <button type="button" className="ghost" onClick={() => setAll(true)}>
          Show all {state!.archived.length}
        </button>
      )}
    </section>
  )
}
