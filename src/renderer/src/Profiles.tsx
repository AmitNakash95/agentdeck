import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AgentHubView } from '../../shared/agents'
import { PROFILE_LIMITS, type ProfileInput, type ProfileView } from '../../shared/profiles'
import type { ProfileCopy, ProfilesView, SaverInfo } from '../../shared/types'
import { ConfirmDialog } from './Confirm'
import { useDialog } from './dialog'
import { Icon } from './Icon'
import { ModelPicker } from './ModelPicker'

const reason = (e: unknown) => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const BLANK: ProfileInput = { title: '', instructions: '', model: '', agents: [], reviewer: '', mcp: '', strictMcp: false, skills: [], savers: [], allow: [], deny: [], hooks: '', env: {}, setup: '', check: '' }

/** What a profile holds, in a few words. */
export function profileSummary(p: ProfileInput): string {
  const n = (count: number, one: string) => (count ? [`${count} ${one}${count === 1 ? '' : 's'}`] : [])
  const parts = [
    ...(p.instructions ? ['instructions'] : []),
    ...(p.model ? [p.model] : []),
    ...n(p.agents.length, 'agent'),
    ...(p.mcp ? ['MCP servers'] : []),
    ...n(p.skills.length, 'skill'),
    ...n(p.savers.length, 'token saver'),
    ...n(p.allow.length + p.deny.length, 'permission rule'),
    ...(p.hooks ? ['hooks'] : []),
    ...(p.setup ? ['setup command'] : []),
    ...(p.check ? ['check command'] : [])
  ]
  return parts.join(' · ') || 'Empty'
}

/** Every command a copy from elsewhere would run, to read before it is used. */
export function CopyList({ copies, picked, setPicked }: { copies: ProfileCopy[]; picked: string[]; setPicked: (ids: string[]) => void }) {
  return (
    <>
      {copies.map((c) => (
        <div key={c.id} className="profile-copy">
          <label className="check-row">
            <input type="checkbox" checked={picked.includes(c.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id))} />
            {c.title}
          </label>
          {c.commands.length ? (
            <ul aria-label={`What ${c.title} runs`}>
              {c.commands.map((line, i) => (
                <li key={i}>
                  <code>{line}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Runs no commands.</p>
          )}
        </div>
      ))}
    </>
  )
}

/** The Profiles tab under Tools: your named setups for Claude Code sessions. */
export function Profiles() {
  const [view, setView] = useState<ProfilesView | null>(null)
  const [editing, setEditing] = useState<ProfileInput | null>(null)
  const [removing, setRemoving] = useState<ProfileView | null>(null)
  const [restoring, setRestoring] = useState<{ teamId: string; name: string; copies: ProfileCopy[] } | null>(null)
  const [error, setError] = useState('')
  const run = async <T,>(p: Promise<T>, then: (v: T) => void) => {
    setError('')
    try {
      then(await p)
    } catch (e) {
      setError(reason(e))
    }
  }
  useEffect(() => void run(window.api.profiles(), setView), [])
  if (!view) return error ? <div className="error">{error}</div> : <p className="muted">Reading…</p>
  const teams = view.backupTeams
  return (
    <div className="agents">
      <div className="agents-actions">
        <button className="primary" onClick={() => setEditing(BLANK)}>
          <Icon name="plus" size={14} />
          New profile
        </button>
        {teams
          .filter((t) => !t.why)
          .map((t) => (
            <button key={t.id} className="ghost" onClick={() => void run(window.api.profileServerCopies(t.id), (copies) => setRestoring({ teamId: t.id, name: t.name, copies }))}>
              Restore from {t.name}…
            </button>
          ))}
      </div>
      {error && <div className="error">{error}</div>}
      {!view.profiles.length && (
        <div className="panel tools-empty">
          <Icon name="tools" size={22} className="accent" />
          <strong>No profiles yet</strong>
          <p className="muted">A profile is your own setup on top of Claude Code: instructions, tools and guardrails for one kind of work. Pick it in New session.</p>
        </div>
      )}
      {view.profiles.map((p) => (
        <article key={p.id} className="panel agent-card" aria-label={p.title}>
          <header className="has-action">
            <div className="panel-head">
              <h2>
                <Icon name="tools" size={15} />
                {p.title}
              </h2>
              <span className="muted">
                {profileSummary(p)}
                {p.backupTeam ? ` · ${p.backupError ? 'Not backed up' : 'Backed up'} to ${teams.find((t) => t.id === p.backupTeam)?.name ?? 'a team you left'}` : ''}
              </span>
              {p.backupError && <span className="error">{p.backupError}</span>}
            </div>
            <div className="row">
              <button onClick={() => setEditing(p)}>Edit</button>
              <button className="ghost" onClick={() => setRemoving(p)}>
                Delete…
              </button>
            </div>
          </header>
        </article>
      ))}
      <p className="muted tools-foot">Profiles work with Claude Code and Ollama, add to your normal setup, and are yours only.</p>
      {editing && <Editor initial={editing} teams={teams} onClose={() => setEditing(null)} onSaved={(v) => (setView(v), setEditing(null))} />}
      {restoring && (
        <Restore {...restoring} onClose={() => setRestoring(null)} onRestore={(ids) => void run(window.api.restoreProfiles(restoring.teamId, ids), (v) => (setView(v), setRestoring(null)))} />
      )}
      {removing && (
        <ConfirmDialog
          title={`Delete ${removing.title}?`}
          confirmLabel="Delete"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => run(window.api.removeProfile(removing.id), (v) => (setView(v), setRemoving(null)))}
        >
          <p>It is removed from this computer{removing.backupTeam ? ' and from the team server' : ''}. Sessions that use it carry on without it the next time they start.</p>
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

const lines = (text: string) => text.split('\n')
const envText = (env: Record<string, string>) => Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n')
const readEnv = (text: string) =>
  Object.fromEntries(
    lines(text)
      .filter((l) => l.trim())
      .map((l) => {
        const at = l.indexOf('=')
        return at < 0 ? [l.trim(), ''] : [l.slice(0, at).trim(), l.slice(at + 1).trim()]
      })
  )

function Editor({ initial, teams, onClose, onSaved }: { initial: ProfileInput; teams: ProfilesView['backupTeams']; onClose: () => void; onSaved: (v: ProfilesView) => void }) {
  const [p, setP] = useState<ProfileInput>(initial)
  const [env, setEnv] = useState(envText(initial.env))
  const [agents, setAgents] = useState<AgentHubView['agents']>([])
  const [savers, setSavers] = useState<SaverInfo[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => void window.api.agentHub().then((v) => setAgents(v?.agents ?? [])), [])
  useEffect(() => void window.api.savers().then((v) => setSavers(v?.catalog ?? [])), [])
  const set = (patch: Partial<ProfileInput>) => setP((cur) => ({ ...cur, ...patch }))
  const good = teams.filter((t) => !t.why)
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id))
  const addSkill = async () => {
    setError('')
    try {
      const skill = await window.api.pickProfileSkill()
      if (skill) setP((cur) => ({ ...cur, skills: [...cur.skills.filter((s) => s.name !== skill.name), skill] }))
    } catch (e) {
      setError(reason(e))
    }
  }
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      onSaved(await window.api.saveProfile({ ...p, env: readEnv(env) }))
    } catch (e) {
      setError(reason(e))
      setBusy(false)
    }
  }
  return (
    <Modal title={initial.id ? `Edit ${initial.title}` : 'New profile'} onClose={onClose}>
      <label htmlFor="pf-title">Name</label>
      <input id="pf-title" autoFocus value={p.title} maxLength={PROFILE_LIMITS.title} onChange={(e) => set({ title: e.target.value })} placeholder="Backend" />

      <h3>Instructions</h3>
      <label htmlFor="pf-how">What the agent should always do in this profile</label>
      <textarea id="pf-how" rows={6} value={p.instructions} maxLength={PROFILE_LIMITS.instructions} onChange={(e) => set({ instructions: e.target.value })} />
      <p className="muted">A resumed conversation keeps the instructions it started with until it is compacted.</p>
      <label>Model</label>
      <div className="row field-row">
        <ModelPicker agent="claude" value={p.model} onChange={(model) => set({ model })} />
      </div>
      {agents.length > 0 && (
        <fieldset className="agent-tools">
          <legend>Your agents in every session</legend>
          {agents.map((a) => (
            <label key={a.id} className="check-row">
              <input type="checkbox" checked={p.agents.includes(a.id)} onChange={(e) => set({ agents: toggle(p.agents, a.id, e.target.checked) })} />
              {a.title}
            </label>
          ))}
          <label htmlFor="pf-reviewer">Default reviewer</label>
          <select id="pf-reviewer" value={p.reviewer} onChange={(e) => set({ reviewer: e.target.value })}>
            <option value="">None</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
          </select>
        </fieldset>
      )}

      <h3>Tools</h3>
      <label htmlFor="pf-mcp">MCP servers (JSON)</label>
      <textarea id="pf-mcp" rows={5} className="mono" spellCheck={false} value={p.mcp} onChange={(e) => set({ mcp: e.target.value })} placeholder={'{"mcpServers": {"docs": {"command": "npx", "args": ["-y", "docs-server"]}}}'} />
      <label className="check-row">
        <input type="checkbox" checked={p.strictMcp} onChange={(e) => set({ strictMcp: e.target.checked })} />
        Only these MCP servers <span className="optional">leaves out the ones you and the project configured</span>
      </label>
      <label>Skills</label>
      {p.skills.map((s) => (
        <div key={s.name} className="row profile-skill">
          <span>
            {s.name} <span className="optional">{s.description}</span>
          </span>
          <button className="icon-button" aria-label={`Remove skill ${s.name}`} title="Remove" onClick={() => set({ skills: p.skills.filter((x) => x.name !== s.name) })}>
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
      <button className="link" disabled={p.skills.length >= PROFILE_LIMITS.skills} onClick={() => void addSkill()}>
        Add a skill folder…
      </button>
      <p className="muted">The skill is copied into the profile as text: hooks and pre-approved tools it declares are taken out.</p>
      {savers.length > 0 && (
        <fieldset className="agent-tools">
          <legend>Token savers</legend>
          {savers.map((s) => (
            <label key={s.id} className="check-row">
              <input type="checkbox" checked={p.savers.includes(s.id)} onChange={(e) => set({ savers: toggle(p.savers, s.id, e.target.checked) })} />
              {s.title} <span className="optional">{s.needs}</span>
            </label>
          ))}
        </fieldset>
      )}

      <h3>Guardrails</h3>
      <label htmlFor="pf-deny">Never allowed (one rule per line)</label>
      <textarea id="pf-deny" rows={3} className="mono" spellCheck={false} value={p.deny.join('\n')} onChange={(e) => set({ deny: lines(e.target.value) })} placeholder={'Bash(git push --force:*)\nRead(./.env)'} />
      <label htmlFor="pf-allow">Runs without asking (one rule per line)</label>
      <textarea id="pf-allow" rows={3} className="mono" spellCheck={false} value={p.allow.join('\n')} onChange={(e) => set({ allow: lines(e.target.value) })} placeholder="Bash(npm test:*)" />
      <label htmlFor="pf-hooks">Hooks (JSON, as in Claude Code’s settings)</label>
      <textarea id="pf-hooks" rows={5} className="mono" spellCheck={false} value={p.hooks} onChange={(e) => set({ hooks: e.target.value })} placeholder={'{"PostToolUse": [{"matcher": "Edit", "hooks": [{"type": "command", "command": "npx prettier --write ."}]}]}'} />
      <label htmlFor="pf-check">“Done” check command</label>
      <input id="pf-check" className="mono" value={p.check} onChange={(e) => set({ check: e.target.value })} placeholder="npm test" />
      <label htmlFor="pf-setup">Setup command</label>
      <input id="pf-setup" className="mono" value={p.setup} onChange={(e) => set({ setup: e.target.value })} placeholder="npm install" />
      <p className="muted">These two replace the repository’s own commands in sessions of this profile.</p>
      <label htmlFor="pf-env">Variables (NAME=value, no secrets)</label>
      <textarea id="pf-env" rows={2} className="mono" spellCheck={false} value={env} onChange={(e) => setEnv(e.target.value)} />

      <label className="check-row">
        <input type="checkbox" checked={!!p.backupTeam} disabled={!good.length && !p.backupTeam} onChange={(e) => set({ backupTeam: e.target.checked ? good[0]?.id : undefined })} />
        Also back it up to a team server <span className="optional">only you can read it there; the copy on this computer stays the primary one</span>
      </label>
      {p.backupTeam && good.length > 1 && (
        <select aria-label="Team server" value={p.backupTeam} onChange={(e) => set({ backupTeam: e.target.value })}>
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
        <button className="primary" disabled={!p.title.trim() || busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save profile'}
        </button>
      </div>
    </Modal>
  )
}

/** What the server holds that differs from this computer; you read what each runs, then choose. */
function Restore({ name, copies, onClose, onRestore }: { name: string; copies: ProfileCopy[]; onClose: () => void; onRestore: (ids: string[]) => void }) {
  const [picked, setPicked] = useState<string[]>([])
  return (
    <Modal title={`Your profiles on ${name}`} onClose={onClose}>
      {!copies.length && <p className="muted">Nothing to restore: this computer already has every copy the server holds.</p>}
      {copies.length > 0 && <p className="muted">Read what each one runs. Whoever runs the server’s database could have changed it.</p>}
      <CopyList copies={copies} picked={picked} setPicked={setPicked} />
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
