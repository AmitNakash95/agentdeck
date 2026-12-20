import { useEffect, useMemo, useRef, useState } from 'react'
import type { ContextEntry, ContextFile, ContextPreview, ContextSet, TeamContextView } from '../../shared/types'
import { CONTEXT_LIMITS, TEAM_SCOPE, formatSize, layersFor, normalizeScope, renderContext, safeFileName } from '../../shared/context'
import { Icon } from './Icon'

const clean = (e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const OTHER = '\0other'

/** Reads a text file chosen by the person. Binary files are refused here and again in the main process. */
async function readTextFile(file: File): Promise<ContextFile> {
  if (file.size > CONTEXT_LIMITS.fileBytes) throw new Error(`${file.name} is ${formatSize(file.size)}; the limit is ${formatSize(CONTEXT_LIMITS.fileBytes)} per file.`)
  let content: string
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  } catch {
    throw new Error(`${file.name} is not a text file. Only text files (Markdown, plain text, JSON, YAML, source) can be attached.`)
  }
  if (content.includes('\0')) throw new Error(`${file.name} is not a text file.`)
  return { name: safeFileName(file.name), content }
}

const empty = (): ContextSet => ({ prompt: '', mode: 'extend', files: [] })
const sizeOf = (s: ContextSet) => new TextEncoder().encode(s.prompt).length + s.files.reduce((n, f) => n + new TextEncoder().encode(f.content).length, 0)

/** Tools → Initial context: a preprompt and reference files per team and per project, given to every new session. */
export function InitialContextPanel() {
  const [views, setViews] = useState<TeamContextView[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    void window.api.contexts().then(setViews).catch((e: Error) => setError(clean(e)))
  }, [])

  if (!views) return error ? <div className="error">{error}</div> : null
  return (
    <section className="panel" aria-labelledby="ctx-h">
      <header>
        <h2 id="ctx-h">
          <Icon name="book" size={15} />
          Initial context
        </h2>
        <span className="muted">
          A standing preprompt and reference files for a team or a project. Every new session starts by reading them (Claude Code, Codex, Gemini, Ollama), from{' '}
          <code>.agentdeck/INITIAL-CONTEXT.md</code>, kept out of git; your repository’s own <code>CLAUDE.md</code>, <code>AGENTS.md</code> and <code>GEMINI.md</code> are never touched.
        </span>
      </header>
      <div className="panel-body">
        {error && <div className="error" onClick={() => setError('')}>{error}</div>}
        {views.map((v) => (
          <TeamBlock key={v.teamId} view={v} setViews={setViews} setError={setError} />
        ))}
      </div>
    </section>
  )
}

function TeamBlock({ view, setViews, setError }: { view: TeamContextView; setViews: (v: TeamContextView[]) => void; setError: (e: string) => void }) {
  const [scope, setScope] = useState(TEAM_SCOPE)
  const [other, setOther] = useState('')
  const [busy, setBusy] = useState(false)
  const key = scope === OTHER ? normalizeScope(other) : scope
  const approved = (s: string) => view.entries.find((e) => e.scope === s && e.status === 'approved')
  const current = key ? approved(key) : undefined
  const waiting = view.entries.filter((e) => e.status === 'proposed')

  const act = async (p: Promise<TeamContextView[]>) => {
    setBusy(true)
    setError('')
    try {
      setViews(await p)
    } catch (e) {
      setError(clean(e as Error))
    }
    setBusy(false)
  }
  const label = (s: string) => (s === TEAM_SCOPE ? 'The whole team (every project)' : s)

  return (
    <div className="ctx-team">
      <h3>
        <Icon name="users" size={14} />
        {view.teamName}
        {view.admin && !view.personal && <span className="pill">admin</span>}
      </h3>
      <p className="muted small">
        {view.error
          ? `Could not reach the team: ${view.error}`
          : view.shared
            ? view.admin
              ? 'Shared through the team server: your changes apply at once, to every teammate’s new sessions.'
              : 'Shared through the team server: your changes are proposals; the admin approves them before teammates get them.'
            : view.personal
              ? 'Only on this computer: for your own sessions.'
              : 'This team has no server to share through, so this stays on this computer.'}
      </p>
      {waiting.length > 0 && (
        <div className="ctx-group">
          <div className="results-label">{view.admin ? 'Waiting for your approval' : 'Your proposals, waiting for the admin'}</div>
          {waiting.map((e) => (
            <Proposal key={e.id} entry={e} admin={view.admin} busy={busy} act={(approve) => act(window.api.decideContext(view.teamId, e.id, approve))} withdraw={() => act(window.api.removeContext(view.teamId, e.id))} />
          ))}
        </div>
      )}
      <div className="row ctx-scope">
        <select value={scope} onChange={(e) => setScope(e.target.value)} aria-label={`Where it applies in ${view.teamName}`}>
          <option value={TEAM_SCOPE}>{label(TEAM_SCOPE)}{approved(TEAM_SCOPE) ? ' · has context' : ''}</option>
          {view.repos.map((r) => (
            <option key={r} value={r}>
              Project {r}
              {approved(r) ? ' · has context' : ''}
            </option>
          ))}
          <option value={OTHER}>Another project…</option>
        </select>
        {scope === OTHER && <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="github.com/owner/name" aria-label="Project (host/owner/name)" />}
      </div>
      {key && (
        <Editor
          // A fresh editor for each team, place and saved version.
          key={`${view.teamId}|${key}|${current?.id ?? ''}|${current?.updatedAt ?? ''}`}
          view={view}
          scope={key}
          current={current}
          busy={busy}
          save={(set) => act(window.api.saveContext(view.teamId, key, set))}
          remove={current ? () => act(window.api.removeContext(view.teamId, current.id)) : undefined}
          team={approved(TEAM_SCOPE)}
        />
      )}
    </div>
  )
}

function Proposal({ entry, admin, busy, act, withdraw }: { entry: ContextEntry; admin: boolean; busy: boolean; act: (approve: boolean) => void; withdraw: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="ctx-proposal">
      <div className="row-item static">
        <button className="ghost disclose" aria-expanded={open} onClick={() => setOpen(!open)} title="Read it">
          <span className="chev">›</span>
        </button>
        <span className="row-main">
          <strong>{entry.scope === TEAM_SCOPE ? 'The whole team' : entry.scope}</strong>
          <span className="muted">
            {entry.author} · {entry.prompt.length.toLocaleString('en')} characters · {entry.files.length} file{entry.files.length === 1 ? '' : 's'}
            {entry.scope !== TEAM_SCOPE && entry.mode === 'replace' ? " · replaces the team's" : ''}
          </span>
        </span>
        {admin ? (
          <>
            <button className="ghost" disabled={busy} onClick={() => act(false)}>Reject</button>
            <button className="primary" disabled={busy} onClick={() => act(true)}>
              <Icon name="check" size={13} />
              Approve
            </button>
          </>
        ) : (
          entry.mine && (
            <button className="ghost" disabled={busy} onClick={withdraw}>Withdraw</button>
          )
        )}
      </div>
      {open && (
        <div className="ctx-read">
          <pre>{entry.prompt || '(no preprompt)'}</pre>
          {entry.files.map((f) => (
            <details key={f.name}>
              <summary className="mono">{f.name}</summary>
              <pre>{f.content}</pre>
            </details>
          ))}
        </div>
      )}
    </div>
  )
}

function Editor({
  view,
  scope,
  current,
  team,
  busy,
  save,
  remove
}: {
  view: TeamContextView
  scope: string
  current?: ContextEntry
  team?: ContextEntry
  busy: boolean
  save: (set: ContextSet) => Promise<void>
  remove?: () => Promise<void>
}) {
  const project = scope !== TEAM_SCOPE
  const [draft, setDraft] = useState<ContextSet>(current ? { prompt: current.prompt, mode: current.mode, files: current.files } : empty())
  const [problem, setProblem] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const size = sizeOf(draft)
  const dirty = JSON.stringify(draft) !== JSON.stringify(current ? { prompt: current.prompt, mode: current.mode, files: current.files } : empty())
  const tooBig = draft.prompt.length > CONTEXT_LIMITS.prompt || size > CONTEXT_LIMITS.totalBytes || draft.files.length > CONTEXT_LIMITS.files
  const blank = !draft.prompt.trim() && !draft.files.length

  const attach = async (list: FileList | null) => {
    if (!list?.length) return
    setProblem('')
    try {
      const read = await Promise.all([...list].map(readTextFile))
      setDraft((d) => {
        // A file with the same name replaces the earlier one.
        const files = [...d.files.filter((f) => !read.some((r) => r.name.toLowerCase() === f.name.toLowerCase())), ...read]
        return { ...d, files }
      })
    } catch (e) {
      setProblem((e as Error).message)
    }
  }

  // What a session would receive if this were saved: the team's set (in force) and this one.
  const text = useMemo(() => {
    const names = { team: view.teamName, project: scope }
    const layers = project ? layersFor(team ?? null, draft, names) : layersFor(draft, null, names)
    return renderContext(layers)
  }, [draft, team, project, scope, view.teamName])

  return (
    <div className="ctx-editor">
      <label htmlFor={`ctx-p-${view.teamId}`}>Preprompt</label>
      <textarea
        id={`ctx-p-${view.teamId}`}
        rows={7}
        value={draft.prompt}
        onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
        placeholder={project ? 'How to work in this project: conventions, how to run and test it, what to avoid…' : 'How this team works: rules every project follows, tone, review habits…'}
      />
      <div className="muted small">
        {draft.prompt.length.toLocaleString('en')} / {CONTEXT_LIMITS.prompt.toLocaleString('en')} characters
      </div>
      {project && (
        <div className="row ctx-mode" role="radiogroup" aria-label="How it combines with the team's context">
          <label>
            <input type="radio" name={`ctx-mode-${view.teamId}`} checked={draft.mode === 'extend'} onChange={() => setDraft({ ...draft, mode: 'extend' })} /> Add to the team’s context
          </label>
          <label>
            <input type="radio" name={`ctx-mode-${view.teamId}`} checked={draft.mode === 'replace'} onChange={() => setDraft({ ...draft, mode: 'replace' })} /> Replace the team’s context
          </label>
        </div>
      )}
      <div className="ctx-files">
        <div className="results-label">Files ({draft.files.length} of {CONTEXT_LIMITS.files})</div>
        {draft.files.map((f) => (
          <div key={f.name} className="row-item static">
            <span className="row-main">
              <strong className="mono">{f.name}</strong>
              <span className="muted">{formatSize(new TextEncoder().encode(f.content).length)}</span>
            </span>
            <button className="ghost" onClick={() => setDraft({ ...draft, files: draft.files.filter((x) => x.name !== f.name) })} aria-label={`Remove ${f.name}`}>
              Remove
            </button>
          </div>
        ))}
        <div className="row ctx-attach">
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            accept=".md,.markdown,.txt,.json,.yaml,.yml,.toml,.csv,.xml,.html,.ts,.tsx,.js,.jsx,.py,.go,.rs,.java,.rb,.sh,.sql,text/*"
            onChange={(e) => {
              void attach(e.target.files)
              e.target.value = ''
            }}
          />
          <button type="button" onClick={() => picker.current?.click()}>
            <Icon name="upload" size={13} />
            Attach text files
          </button>
          <span className="muted small">up to {formatSize(CONTEXT_LIMITS.fileBytes)} each, {formatSize(CONTEXT_LIMITS.totalBytes)} in all · copied into AgentDeck, never run</span>
        </div>
      </div>
      {problem && <div className="error-text small">{problem}</div>}
      {tooBig && <div className="error-text small">That is {formatSize(size)} in all; reduce it to {formatSize(CONTEXT_LIMITS.totalBytes)} or less.</div>}
      <details className="ctx-preview">
        <summary>What a new session will receive{dirty ? ' (with your changes)' : ''}</summary>
        {text ? <pre>{text}</pre> : <p className="muted small">Nothing yet: sessions here start without initial context.</p>}
      </details>
      <div className="row ctx-actions">
        <button
          className="primary"
          disabled={busy || !dirty || tooBig || blank}
          onClick={() => void save(draft)}
          title={view.shared && !view.admin ? 'The admin approves it before teammates get it.' : undefined}
        >
          {view.shared && !view.admin ? 'Propose' : 'Save'}
        </button>
        {remove && view.admin && (
          <button className="ghost" disabled={busy} onClick={() => confirm(`Remove this context from ${project ? scope : view.teamName}? New sessions stop getting it.`) && void remove()}>
            Remove
          </button>
        )}
      </div>
    </div>
  )
}

/** In the new-session form: whether the session will start with initial context, and from where. */
export function ContextNote({ teamId, repo }: { teamId: string; repo: string }) {
  const [p, setP] = useState<ContextPreview | null>(null)
  useEffect(() => {
    setP(null)
    if (!repo) return
    let live = true
    void window.api
      .previewContext(teamId, repo)
      .then((r) => live && setP(r))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [teamId, repo])
  if (!p?.text) return null
  const files = p.layers.reduce((n, l) => n + l.files.length, 0)
  return (
    <p className="muted small ctx-note">
      <Icon name="book" size={12} /> Starts with initial context from {p.layers.map((l) => l.label).join(' and ')}
      {files ? ` and ${files} file${files === 1 ? '' : 's'}` : ''}.
    </p>
  )
}
