import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AGENT_LIMITS, AGENT_TOOLS, READ_ONLY_TOOLS, type AgentDef, type AgentHubView, type AgentInput, type AgentView } from '../../shared/agents'
import { MODEL_NAME, type Project } from '../../shared/types'
import { ConfirmDialog } from './Confirm'
import { useDialog } from './dialog'
import { Icon } from './Icon'
import { ModelPicker } from './ModelPicker'
import { RivalModelTip } from './RivalModelTip'

const reason = (e: unknown) => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const BLANK: AgentInput = { title: '', when: '', checklist: [''], instructions: '', model: '', tools: [...READ_ONLY_TOOLS], project: null }

/** The Agents tab under Tools: your reviewers and helpers, each with a checklist every run has to answer. */
export function Agents() {
  const [view, setView] = useState<AgentHubView | null>(null)
  const [editing, setEditing] = useState<AgentInput | null>(null)
  const [drafting, setDrafting] = useState(false)
  const [removing, setRemoving] = useState<AgentView | null>(null)
  const [restoring, setRestoring] = useState<{ teamId: string; name: string; copies: AgentDef[] } | null>(null)
  const [error, setError] = useState('')
  const run = async <T,>(p: Promise<T>, then: (v: T) => void) => {
    setError('')
    try {
      then(await p)
    } catch (e) {
      setError(reason(e))
    }
  }
  useEffect(() => void run(window.api.agentHub(), setView), [])
  if (!view) return error ? <div className="error">{error}</div> : <p className="muted">Reading…</p>
  const teams = view.backupTeams
  return (
    <div className="agents">
      <div className="agents-actions">
        <button className="primary" onClick={() => setDrafting(true)}>
          <Icon name="sparkles" size={14} />
          Draft with AI
        </button>
        <button onClick={() => setEditing(BLANK)}>
          <Icon name="plus" size={14} />
          New agent
        </button>
        {teams
          .filter((t) => !t.why)
          .map((t) => (
            <button key={t.id} className="ghost" onClick={() => void run(window.api.agentServerCopies(t.id), (copies) => setRestoring({ teamId: t.id, name: t.name, copies }))}>
              Restore from {t.name}…
            </button>
          ))}
      </div>
      {error && <div className="error">{error}</div>}
      {!view.agents.length && (
        <div className="panel tools-empty">
          <Icon name="agent" size={22} className="accent" />
          <strong>No agents yet</strong>
          <p className="muted">
            An agent does one job the way you want it done: your UX reviewer, your QA agent. You write what it must check, and every run
            reports each item as passed, failed or not checked.
          </p>
        </div>
      )}
      {view.agents.map((a) => (
        <article key={a.id} className="panel agent-card" aria-label={a.title}>
          <header className="has-action">
            <div className="panel-head">
              <h2>
                <Icon name="agent" size={15} />
                {a.title}
              </h2>
              <span className="muted">{a.when}</span>
              <span className="muted">
                {a.checklist.length} check{a.checklist.length === 1 ? '' : 's'} · {a.tools.join(', ')} · {a.project ? a.project.name : 'Personal, every project'}
                {a.backupTeam ? ` · ${a.backupError ? 'Not backed up' : 'Backed up'} to ${teams.find((t) => t.id === a.backupTeam)?.name ?? 'a team you left'}` : ''}
              </span>
              {a.backupError && <span className="error">{a.backupError}</span>}
            </div>
            <div className="row">
              <button onClick={() => setEditing(a)}>Edit</button>
              <button className="ghost" onClick={() => setRemoving(a)}>
                Delete…
              </button>
            </div>
          </header>
        </article>
      ))}
      <p className="muted tools-foot">
        Call an agent from a session: the Agent button in its header, or right-click the session. You can also pick one in New session.
      </p>
      {drafting && <Draft onClose={() => setDrafting(false)} onDraft={(d) => (setDrafting(false), setEditing(d))} />}
      {editing && <Editor initial={editing} teams={teams} onClose={() => setEditing(null)} onSaved={(v) => (setView(v), setEditing(null))} />}
      {restoring && (
        <Restore
          {...restoring}
          onClose={() => setRestoring(null)}
          onRestore={(ids) => void run(window.api.restoreAgents(restoring.teamId, ids), (v) => (setView(v), setRestoring(null)))}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={`Delete ${removing.title}?`}
          confirmLabel="Delete"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => run(window.api.removeAgent(removing.id), (v) => (setView(v), setRemoving(null)))}
        >
          <p>
            Its definition is removed from this computer{removing.backupTeam ? ' and from the team server' : ''}. Reports of past runs stay
            with their sessions.
          </p>
        </ConfirmDialog>
      )}
    </div>
  )
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const dialog = useDialog(onClose)
  // No closing on a click outside: it would throw away what was typed.
  return createPortal(
    <div className="modal-bg">
      <div ref={dialog} className="modal wide" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>,
    document.body
  )
}

/** Describe it in your own words, answer what is unclear, then review the draft. Nothing is saved here. */
function Draft({ onClose, onDraft }: { onClose: () => void; onDraft: (d: AgentInput) => void }) {
  const [description, setDescription] = useState('')
  const [questions, setQuestions] = useState<string[]>([])
  const [answers, setAnswers] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true)
    setError('')
    try {
      const r = await window.api.draftAgent(description, questions.map((question, i) => ({ question, answer: answers[i] || 'No preference' })))
      if ('draft' in r) return onDraft(r.draft)
      setQuestions(r.questions)
      setAnswers([])
    } catch (e) {
      setError(reason(e))
    }
    setBusy(false)
  }
  return (
    <Modal title="Draft an agent with AI" onClose={onClose}>
      <label htmlFor="ag-describe">What should it do, and what matters to you?</label>
      <textarea
        id="ag-describe"
        autoFocus
        rows={5}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="e.g. My QA agent: before I merge, check that new behaviour has tests, errors are handled, and nothing else broke."
      />
      {questions.map((q, i) => (
        <div key={q} className="draft-q">
          <label htmlFor={`ag-q${i}`}>{q}</label>
          <input id={`ag-q${i}`} value={answers[i] ?? ''} onChange={(e) => setAnswers(Object.assign([...answers], { [i]: e.target.value }))} />
        </div>
      ))}
      <p className="muted">Claude Code writes the draft, with no tools. You review and edit it before anything is saved.</p>
      {error && <div className="error">{error}</div>}
      <div className="row end">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={busy || !description.trim()} onClick={() => void go()}>
          {busy ? 'Writing…' : questions.length ? 'Write the draft' : 'Draft'}
        </button>
      </div>
    </Modal>
  )
}

function Editor({
  initial,
  teams,
  onClose,
  onSaved
}: {
  initial: AgentInput
  teams: AgentHubView['backupTeams']
  onClose: () => void
  onSaved: (v: AgentHubView) => void
}) {
  const [a, setA] = useState<AgentInput>(initial)
  const [projects, setProjects] = useState<Project[]>([])
  const [projectPath, setProjectPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => void window.api.projects().then((p) => setProjects(p ?? [])), [])
  const set = (patch: Partial<AgentInput>) => setA((cur) => ({ ...cur, ...patch }))
  const items = a.checklist.length ? a.checklist : ['']
  const ready = a.title.trim() && a.when.trim() && items.some((c) => c.trim()) && a.tools.length && (!a.model || MODEL_NAME.test(a.model))
  const good = teams.filter((t) => !t.why)
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      onSaved(await window.api.saveAgent({ ...a, checklist: items.filter((c) => c.trim()), ...(projectPath && { projectPath }) }))
    } catch (e) {
      setError(reason(e))
      setBusy(false)
    }
  }
  return (
    <Modal title={initial.id ? `Edit ${initial.title}` : 'New agent'} onClose={onClose}>
      <label htmlFor="ag-title">Name</label>
      <input id="ag-title" autoFocus value={a.title} maxLength={AGENT_LIMITS.title} onChange={(e) => set({ title: e.target.value })} placeholder="QA agent" />
      <label htmlFor="ag-when">When to use it</label>
      <input id="ag-when" value={a.when} maxLength={AGENT_LIMITS.when} onChange={(e) => set({ when: e.target.value })} placeholder="Before a change is called done" />
      <h3>What it must check</h3>
      <p className="muted">Every run reports each of these. One thing per line, something that can be passed or failed with evidence.</p>
      {items.map((c, i) => (
        <div key={i} className="row check-line">
          <span className="muted">{i + 1}.</span>
          <input
            aria-label={`Check ${i + 1}`}
            value={c}
            maxLength={AGENT_LIMITS.item}
            onChange={(e) => set({ checklist: items.map((x, j) => (j === i ? e.target.value : x)) })}
          />
          <button className="icon-button" aria-label={`Remove check ${i + 1}`} title="Remove" disabled={items.length === 1} onClick={() => set({ checklist: items.filter((_, j) => j !== i) })}>
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
      <button className="link" disabled={items.length >= AGENT_LIMITS.items} onClick={() => set({ checklist: [...items, ''] })}>
        Add a check
      </button>
      <label htmlFor="ag-how">Instructions</label>
      <textarea id="ag-how" rows={6} value={a.instructions} maxLength={AGENT_LIMITS.instructions} onChange={(e) => set({ instructions: e.target.value })} placeholder="How to work, what to look at first, what counts as evidence." />
      <label>Model</label>
      <div className="row field-row">
        <ModelPicker agent="claude" value={a.model} onChange={(model) => set({ model })} />
      </div>
      <RivalModelTip claudeOnly />
      <fieldset className="agent-tools">
        <legend>Allowed tools: give it as few as the job needs</legend>
        {AGENT_TOOLS.map((t) => (
          <label key={t.id} className="check-row">
            <input
              type="checkbox"
              checked={a.tools.includes(t.id)}
              onChange={(e) => set({ tools: e.target.checked ? [...a.tools, t.id] : a.tools.filter((x) => x !== t.id) })}
            />
            {t.label} <span className="optional">{t.id}</span>
          </label>
        ))}
        <p className="muted">
          Claude Code and Gemini CLI hold the agent to these tools. Codex has no per-agent tool limit, and Ollama follows Claude Code.
        </p>
      </fieldset>
      <label htmlFor="ag-scope">Use it in</label>
      <select id="ag-scope" value={projectPath || (a.project ? 'kept' : '')} onChange={(e) => {
        const v = e.target.value
        setProjectPath(v === 'kept' ? '' : v)
        set({ project: v === 'kept' ? initial.project : v ? { key: v, name: v } : null })
      }}>
        <option value="">Every project (personal)</option>
        {initial.project && <option value="kept">Only {initial.project.name}</option>}
        {projects.map((p) => (
          <option key={p.path} value={p.path}>
            Only {p.name}
          </option>
        ))}
      </select>
      <label className="check-row">
        <input
          type="checkbox"
          checked={!!a.backupTeam}
          disabled={!good.length && !a.backupTeam}
          onChange={(e) => set({ backupTeam: e.target.checked ? good[0]?.id : undefined })}
        />
        Also back it up to a team server <span className="optional">only you can read it there; the copy on this computer stays the primary one</span>
      </label>
      {a.backupTeam && good.length > 1 && (
        <select aria-label="Team server" value={a.backupTeam} onChange={(e) => set({ backupTeam: e.target.value })}>
          {good.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      )}
      {!good.length && <p className="muted">{teams[0]?.why ? `${teams[0].name}: ${teams[0].why}` : 'Needs a team with a team server. It is kept on this computer.'}</p>}
      {error && <div className="error">{error}</div>}
      <div className="row end">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!ready || busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save agent'}
        </button>
      </div>
    </Modal>
  )
}

/** What the server holds that differs from this computer; you choose what comes back. */
function Restore({ name, copies, onClose, onRestore }: { name: string; copies: AgentDef[]; onClose: () => void; onRestore: (ids: string[]) => void }) {
  const [picked, setPicked] = useState<string[]>([])
  return (
    <Modal title={`Your agents on ${name}`} onClose={onClose}>
      {!copies.length && <p className="muted">Nothing to restore: this computer already has every copy the server holds.</p>}
      {copies.map((a) => (
        <label key={a.id} className="check-row">
          <input type="checkbox" checked={picked.includes(a.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, a.id] : picked.filter((x) => x !== a.id))} />
          {a.title}{' '}
          <span className="optional">
            {a.checklist.length} checks · {a.tools.join(', ')}
          </span>
        </label>
      ))}
      {copies.length > 0 && <p className="muted">Restoring one you already have replaces yours with the server’s copy.</p>}
      <div className="row end">
        <button onClick={onClose}>Close</button>
        <button className="primary" disabled={!picked.length} onClick={() => onRestore(picked)}>
          Restore
        </button>
      </div>
    </Modal>
  )
}
