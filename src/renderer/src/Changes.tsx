import { useEffect, useState } from 'react'
import type { DiffResult, Session } from '../../shared/types'
import { Icon } from './Icon'

/** The patch cut into one piece per file. */
export function splitPatch(patch: string): string[] {
  return patch.split(/^(?=diff --git )/m).filter((p) => p.startsWith('diff --git '))
}

const chunkFor = (chunks: string[], path: string) => chunks.find((c) => {
  const head = c.slice(0, c.indexOf('\n'))
  return head.endsWith(` b/${path}`) || head.endsWith(` "b/${path}"`)
})

function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')) return 'file'
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'del'
  return ''
}

/** Everything since the branch began, one collapsible diff per file; commit all of what is pending, or some of it. */
export function Changes({ session, onError }: { session: Session; onError: (m: string) => void }) {
  const [diff, setDiff] = useState<DiffResult | null>(null)
  const [message, setMessage] = useState('')
  const [note, setNote] = useState('')
  const [opening, setOpening] = useState(false)
  // Files left out of the next commit, and files whose diff is open. With few files they start open.
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<Set<string> | null>(null)
  const load = () => void window.api.diff(session.id).then(setDiff).catch((e: Error) => onError(e.message))
  useEffect(load, [session.id, session.status])

  const files = diff?.files ?? []
  const pending = files.filter((f) => f.uncommitted)
  const chosen = pending.filter((f) => !skipped.has(f.path))
  const chunks = diff ? splitPatch(diff.patch) : []
  const isOpen = (path: string) => (open ? open.has(path) : files.length <= 5)
  const toggle = (set: Set<string>, value: string) => {
    const next = new Set(set)
    if (!next.delete(value)) next.add(value)
    return next
  }

  const commit = () =>
    void window.api
      .commit(session.id, message, chosen.length === pending.length ? undefined : chosen.flatMap((f) => (f.from ? [f.from, f.path] : [f.path])))
      .then((c) => {
        setNote(`Committed ${c}`)
        setMessage('')
        setSkipped(new Set())
        load()
      })
      .catch((e: Error) => onError(e.message))

  const pr = session.branchState?.pr
  const prLabel = !pr
    ? session.pr ? 'View pull request' : 'Open pull request'
    : pr.state === 'merged' || pr.state === 'closed' ? `View #${pr.number}` : session.branchState?.upstream?.ahead ? `Push to #${pr.number}` : `View #${pr.number}`

  return (
    <div className="changes">
      <div className="commit-bar">
        <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Commit message" />
        <button className="primary" disabled={!message.trim() || !chosen.length} onClick={commit}>
          <Icon name="commit" size={14} />
          {chosen.length === pending.length ? 'Commit all' : `Commit ${chosen.length} of ${pending.length}`}
        </button>
        <button onClick={load}>Refresh</button>
        <button
          title={session.pr ? 'Open its pull request' : 'Push the branch and open a pull request'}
          disabled={opening}
          onClick={() => {
            setOpening(true)
            void window.api
              .openPr(session.id)
              .then((r) => setNote(r.how === 'compare' ? 'Pushed. Finish the pull request in your browser.' : r.how === 'exists' ? 'Opened its pull request.' : 'Pull request created.'))
              .catch((e: Error) => onError(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')))
              .finally(() => setOpening(false))
          }}
        >
          <Icon name="upload" size={14} />
          {opening ? 'Pushing…' : prLabel}
        </button>
        {note && <span className="muted">{note}</span>}
      </div>
      {!diff ? (
        <p className="muted pad">Loading…</p>
      ) : !files.length ? (
        <p className="muted pad">No changes since {session.baseBranch}.</p>
      ) : (
        <>
        {files.length > 1 && (
          <div className="file-tools">
            {pending.length > 1 && (
              <>
                <button className="link" disabled={!skipped.size || chosen.length === pending.length} onClick={() => setSkipped(new Set())}>Select all</button>
                <button className="link" disabled={!chosen.length} onClick={() => setSkipped(new Set(pending.map((f) => f.path)))}>Select none</button>
              </>
            )}
            <span className="spacer" />
            <button className="link" disabled={files.every((f) => isOpen(f.path))} onClick={() => setOpen(new Set(files.map((f) => f.path)))}>Expand all</button>
            <button className="link" disabled={!files.some((f) => isOpen(f.path))} onClick={() => setOpen(new Set())}>Collapse all</button>
          </div>
        )}
        <ul className="file-list">
          {files.map((f) => {
            const chunk = chunkFor(chunks, f.path)
            return (
              <li key={f.path}>
                <div className="file-row">
                  {f.uncommitted ? (
                    <input type="checkbox" checked={!skipped.has(f.path)} aria-label={`Commit ${f.path}`} onChange={() => setSkipped(toggle(skipped, f.path))} />
                  ) : (
                    <span className="committed" title="Already committed"><Icon name="commit" size={13} /></span>
                  )}
                  <button className="file-name" aria-expanded={isOpen(f.path)} onClick={() => setOpen(toggle(open ?? new Set(files.filter((x) => isOpen(x.path)).map((x) => x.path)), f.path))}>
                    <span className="chev">›</span>
                    <span className={`letter ${f.status}`}>{f.status}</span>
                    <span className="mono">{f.path}</span>
                  </button>
                </div>
                {isOpen(f.path) && (
                  <pre className="patch">
                    {chunk
                      ? chunk.replace(/\n$/, '').split('\n').map((line, i) => <div key={i} className={lineClass(line)}>{line || ' '}</div>)
                      : <div>No text to show.</div>}
                  </pre>
                )}
              </li>
            )
          })}
        </ul>
        </>
      )}
    </div>
  )
}
