import { useDialog } from './dialog'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Icon } from './Icon'
import { agentLabel, similarLessons } from '../../shared/review'
import type { Learning, LessonDetails as Details, ReviewItem, ReviewView } from '../../shared/types'

type Tab = 'suggested' | 'approved' | 'history'

const VERB: Record<string, string> = {
  suggested: 'suggested a lesson',
  saved: 'saved a lesson',
  approved: 'approved a lesson',
  edited: 'edited and approved a lesson',
  rejected: 'rejected a lesson',
  removed: 'removed a lesson',
  decision: 'recorded a decision'
}
const project = (repo: string) => repo.split('/').slice(-2).join('/')
const day = (iso: string) => iso.slice(0, 10)

/**
 * A fixed-size list that scrolls. When more is hidden below, it says so ("Scroll for more", which also scrolls) and fades
 * the last row, so nobody has to guess that there is more.
 */
function ScrollList({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  const check = () => {
    const el = ref.current
    if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 8)
  }
  useEffect(check) // after every render: the content may have grown or shrunk
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <div className={`review-scroll${more ? ' has-more' : ''}`}>
      <div className="review-list" role="tabpanel" ref={ref} onScroll={check}>
        {children}
      </div>
      {more && (
        <button className="scroll-more" onClick={() => ref.current?.scrollBy({ top: ref.current.clientHeight * 0.8, behavior: 'smooth' })}>
          Scroll for more ↓
        </button>
      )}
    </div>
  )
}

/** The details as text boxes hold them: lists are typed with commas between. */
type Form = Record<'title' | 'source' | 'commit' | 'checkedOn' | 'repos' | 'topics', string>
type Editing = { id: string; text: string; details: Form }

const editingOf = (l: Learning): Editing => ({
  id: l.id,
  text: l.text,
  details: { title: l.title ?? '', source: l.source ?? '', commit: l.commit ?? '', checkedOn: l.checkedOn ?? '', repos: (l.repos ?? []).join(', '), topics: (l.topics ?? []).join(', ') }
})

/** What to save, or nothing when the boxes were left as they were. */
const detailsFrom = (l: Learning, form: Form): Details | undefined => {
  if (JSON.stringify(form) === JSON.stringify(editingOf(l).details)) return undefined
  const { repos, topics, ...rest } = form
  return { ...rest, repos: repos.split(','), topics: topics.split(',') }
}

const FIELDS: [keyof Form, string, string][] = [
  ['title', 'Title', ''],
  ['source', 'Where it was learned', 'https://…'],
  ['commit', 'Commit', ''],
  ['checkedOn', 'Checked on', 'YYYY-MM-DD'],
  ['repos', 'Also applies to', 'github.com/owner/name, …'],
  ['topics', 'Only for work on', 'words from a ticket or branch, …']
]

function LessonForm({ value, onChange }: { value: Editing; onChange: (v: Editing) => void }) {
  return (
    <>
      <textarea aria-label="Lesson text" rows={4} value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} />
      {FIELDS.map(([name, label, hint]) => (
        <label key={name}>
          {label}
          <input value={value.details[name]} placeholder={hint} onChange={(e) => onChange({ ...value, details: { ...value.details, [name]: e.target.value } })} />
        </label>
      ))}
    </>
  )
}

/** Where a lesson came from and where else it applies, when it says. */
function LessonDetails({ lesson: l }: { lesson: Learning }) {
  const about = [l.title, l.checkedOn && `checked ${l.checkedOn}`, l.repos?.length && `also ${l.repos.join(', ')}`, l.topics?.length && `only for ${l.topics.join(', ')}`].filter(Boolean)
  if (!about.length && !l.source) return null
  return (
    <p className="review-text muted">
      {about.join(' · ')}
      {l.source && (
        <>
          {about.length ? ' · ' : ''}
          <a href={l.source} target="_blank" rel="noreferrer">
            Where it was learned
          </a>
        </>
      )}
    </p>
  )
}

/**
 * Review: lessons AI agents suggested wait here until a person approves them (nothing a session reads changes before
 * that); approved lessons can be removed again; the history shows every decision on every project, and never changes.
 */
export function ReviewDialog({ onClose, onChanged, inline }: { onClose: () => void; onChanged?: () => void; inline?: boolean }) {
  const [view, setView] = useState<ReviewView | null>(null)
  const [tab, setTab] = useState<Tab>('suggested')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<{ id: string; text: string; details: Form } | null>(null)
  const [removing, setRemoving] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [only, setOnly] = useState('')

  useEffect(() => {
    let alive = true
    window.api
      .reviewList()
      .then((v) => alive && setView(v))
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [])

  const run = async (items: ReviewItem[], action: 'approve' | 'reject', text?: string, details?: Details) => {
    if (busy || !items.length) return
    setBusy(true)
    setError('')
    try {
      let next: ReviewView | undefined
      // Details go only with an edit, which is of one lesson.
      for (const l of items) next = await window.api.reviewDecide(l.teamId, l.repo, l.id, action, text, ...(details ? [details] : []))
      if (next) setView(next)
      setEditing(null)
      setRemoving('')
      setPicked(new Set())
      onChanged?.()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const fromAgent = useMemo(() => new Set(view?.history.filter((h) => h.kind === 'suggested').map((h) => h.subject)), [view])
  const projects = useMemo(() => [...new Set(view?.history.map((h) => h.repo))].sort(), [view])
  const history = (view?.history ?? []).filter((h) => !only || h.repo === only)
  const open = (view?.suggested ?? []).filter((l) => l.canReview)

  const similar = useMemo(() => similarLessons(view?.suggested ?? [], [...(view?.suggested ?? []), ...(view?.approved ?? [])]), [view])

  const dialog = useDialog(onClose)
  const body = (
      <div className={`modal review ${inline ? 'inline' : ''}`} role={inline ? 'region' : 'dialog'} aria-modal={inline ? undefined : true} aria-labelledby="review-title" onClick={(e) => e.stopPropagation()} ref={inline ? undefined : dialog}>
        <h2 id="review-title"><Icon name="bulb" size={16} />Review lessons</h2>
        <p className="muted">Lessons an AI agent writes wait here until a person approves them. No session reads one before that.</p>

        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'suggested'} className={tab === 'suggested' ? 'on' : ''} onClick={() => setTab('suggested')}>
            <Icon name="bulb" size={14} />
            Suggested{view ? ` (${view.suggested.length})` : ''}
          </button>
          <button role="tab" aria-selected={tab === 'approved'} className={tab === 'approved' ? 'on' : ''} onClick={() => setTab('approved')}>
            <Icon name="check" size={14} />
            Approved
          </button>
          <button role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>
            <Icon name="clock" size={14} />
            History
          </button>
        </div>

        {error && <div className="error" role="alert">{error}</div>}
        {!view && !error && <p className="muted">Loading…</p>}

        {view && tab === 'suggested' && (
          <ScrollList>
            {view.suggested.length === 0 && <p className="muted">Nothing is waiting. Lessons agents suggest will show up here.</p>}
            {open.length > 1 && (
              <div className="row">
                <button onClick={() => setPicked(picked.size === open.length ? new Set() : new Set(open.map((l) => l.id)))}>
                  {picked.size === open.length ? 'Select none' : 'Select all'}
                </button>
                <button className="primary" disabled={!picked.size || busy} onClick={() => void run(open.filter((l) => picked.has(l.id)), 'approve')}>
                  Approve selected ({picked.size})
                </button>
              </div>
            )}
            {view.suggested.map((l) => (
              <article key={l.id} className="review-item">
                <label className="row">
                  {l.canReview && open.length > 1 && (
                    <input
                      type="checkbox"
                      aria-label={`Select: ${l.text.slice(0, 40)}`}
                      checked={picked.has(l.id)}
                      onChange={() => setPicked((p) => (p.has(l.id) ? new Set([...p].filter((x) => x !== l.id)) : new Set(p).add(l.id)))}
                    />
                  )}
                  <span className="muted">
                    {agentLabel(l.agent)} for {l.author}
                    {l.session ? ` · ${l.session}` : ''} · {project(l.repo)} · {l.teamName} · {day(l.createdAt)}
                  </span>
                </label>
                {editing?.id === l.id ? (
                  <LessonForm value={editing} onChange={setEditing} />
                ) : (
                  <>
                    <p className="review-text">{l.text}</p>
                    <LessonDetails lesson={l} />
                  </>
                )}
                {similar.has(l.id) && (
                  <p className="review-text muted">
                    Looks like a lesson {similar.get(l.id)!.status ? 'also waiting' : 'already approved'}: {similar.get(l.id)!.text}
                  </p>
                )}
                {l.canReview ? (
                  <div className="row end">
                    {editing?.id === l.id ? (
                      <>
                        <button onClick={() => setEditing(null)}>Cancel</button>
                        <button className="primary" disabled={busy || !editing.text.trim()} onClick={() => void run([l], 'approve', editing.text, detailsFrom(l, editing.details))}>
                          Approve with my edit
                        </button>
                      </>
                    ) : (
                      <>
                        <button disabled={busy} onClick={() => void run([l], 'reject')}>
                          Reject
                        </button>
                        <button disabled={busy} onClick={() => setEditing(editingOf(l))}>
                          Edit
                        </button>
                        <button className="primary" disabled={busy} onClick={() => void run([l], 'approve')}>
                          Approve
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  <p className="muted">{l.queued ? `Waiting to upload to ${l.teamName}: it can be approved once it arrives.` : `Only the admin of ${l.teamName} approves or rejects lessons.`}</p>
                )}
              </article>
            ))}
          </ScrollList>
        )}

        {view && tab === 'approved' && (
          <ScrollList>
            {view.approved.length === 0 && <p className="muted">No approved lessons on your projects yet.</p>}
            {view.approved.map((l) => (
              <article key={l.id} className="review-item">
                <span className="muted">
                  {fromAgent.has(l.id) ? `${agentLabel(l.agent)} suggestion, approved` : l.author} · {project(l.repo)} · {l.teamName} · {day(l.createdAt)}
                </span>
                {editing?.id === l.id ? (
                  <>
                    <LessonForm value={editing} onChange={setEditing} />
                    <div className="row end">
                      <button onClick={() => setEditing(null)}>Cancel</button>
                      <button className="primary" disabled={busy || !editing.text.trim()} onClick={() => void run([l], 'approve', editing.text, detailsFrom(l, editing.details))}>
                        Save
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="review-text">{l.text}</p>
                    <LessonDetails lesson={l} />
                  </>
                )}
                {!!l.wrong && (
                  <div className="row end">
                    <span className="warn">{l.wrong === 1 ? 'A session' : `${l.wrong} sessions`} said this is wrong.</span>
                    {l.canReview && (
                      <button disabled={busy} onClick={() => void run([l], 'approve')}>
                        It is right
                      </button>
                    )}
                  </div>
                )}
                {l.canReview && removing !== l.id && editing?.id !== l.id && (
                  <div className="row end">
                    <button disabled={busy} onClick={() => setEditing(editingOf(l))}>
                      Edit
                    </button>
                  </div>
                )}
                {l.canReview &&
                  editing?.id !== l.id &&
                  (removing === l.id ? (
                    <div className="row end">
                      <span className="muted">Remove it from every future session?</span>
                      <button onClick={() => setRemoving('')}>Keep</button>
                      <button className="danger" disabled={busy} onClick={() => void run([l], 'reject')}>
                        Remove lesson
                      </button>
                    </div>
                  ) : (
                    <div className="row end">
                      <button onClick={() => setRemoving(l.id)}>Remove…</button>
                    </div>
                  ))}
              </article>
            ))}
          </ScrollList>
        )}

        {view && tab === 'history' && (
          <ScrollList>
            <p className="muted">Every decision on your projects, newest first. It is only ever added to: nothing here can be edited or deleted.</p>
            {view.tally.length > 0 && (
              <table className="tally" aria-label="What each agent suggested">
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Suggested</th>
                    <th>Approved</th>
                    <th>Edited</th>
                    <th>Rejected</th>
                    <th>Waiting</th>
                  </tr>
                </thead>
                <tbody>
                  {view.tally.map((t) => (
                    <tr key={t.agent}>
                      <td>{t.agent}</td>
                      <td>{t.suggested}</td>
                      <td>{t.approved}</td>
                      <td>{t.edited}</td>
                      <td>{t.rejected}</td>
                      <td>{t.pending}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {projects.length > 1 && (
              <select aria-label="Project" value={only} onChange={(e) => setOnly(e.target.value)}>
                <option value="">All projects</option>
                {projects.map((p) => (
                  <option key={p} value={p}>
                    {project(p)}
                  </option>
                ))}
              </select>
            )}
            {history.length === 0 && <p className="muted">No decisions recorded yet.</p>}
            {history.map((h) => (
              <article key={h.id} className="review-item">
                <span>
                  <strong>{h.actor}</strong> {h.by === 'agent' && h.kind !== 'decision' ? `(${agentLabel(h.agent)}) ` : ''}
                  {VERB[h.kind]} <span className="muted">· {project(h.repo)} · {h.teamName} · {day(h.at)}</span>
                </span>
                {h.kind === 'edited' && h.before !== undefined && (
                  <>
                    <p className="review-text">
                      <span className="muted">Before: </span>
                      {h.before}
                    </p>
                    <p className="review-text">
                      <span className="muted">After: </span>
                      {h.text}
                    </p>
                  </>
                )}
                {h.kind !== 'edited' && <p className="review-text">{h.text}</p>}
              </article>
            ))}
          </ScrollList>
        )}

        {!inline && (
          <div className="row end">
            <button onClick={onClose}>Close</button>
          </div>
        )}
      </div>
  )
  return inline ? body : (
    <div className="modal-bg" onClick={onClose}>
      {body}
    </div>
  )
}

/** The Overview tab's count of suggested lessons waiting for a person. Reloads on a timer and whenever a decision is made. */
export function useReviewCount(): number {
  const [count, setCount] = useState(0)
  useEffect(() => {
    const load = () => void Promise.resolve(window.api.reviewCount()).then(setCount, () => undefined)
    load()
    const t = setInterval(load, 20_000)
    window.addEventListener(REVIEW_CHANGED, load)
    return () => (clearInterval(t), window.removeEventListener(REVIEW_CHANGED, load))
  }, [])
  return count
}

/** Tells the badge to reload now (after approving or rejecting). */
export const REVIEW_CHANGED = 'agentdeck:review-changed'

export function ReviewBadge({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <span className="tab-badge" role="status" aria-label={`${count} suggested lesson${count === 1 ? '' : 's'} waiting for review`} title="Suggested lessons waiting for review">
      {count > 999 ? '999+' : count}
    </span>
  )
}
