import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AgentHubView } from '../../shared/agents'
import { PROFILE_LIMITS, type ProfileInput, type ProfileView } from '../../shared/profiles'
import type { ProfileCopy, ProfilesView, SaverInfo } from '../../shared/types'
import { ConfirmDialog } from './Confirm'
import { useDialog } from './dialog'
import { Icon } from './Icon'
import { ModelPicker } from './ModelPicker'
import { RivalModelTip } from './RivalModelTip'
import { fromRows, toRows, type McpRow } from './mcpRows'

const reason = (e: unknown) => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const BLANK: ProfileInput = { title: '', instructions: '', model: '', agents: [], reviewer: '', mcp: '', strictMcp: false, skills: [], savers: [], allow: [], deny: [], hooks: '', env: {}, setup: '', check: '' }

const count = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? '' : 's'}`] : [])
const rules = (list: string[]) => list.filter((r) => r.trim()).length
const serverCount = (mcp: string) => toRows(mcp)?.length ?? (mcp.trim() ? 1 : 0)

/** What a profile holds, in a few words. */
export function profileParts(p: ProfileInput): string[] {
  return [
    ...(p.instructions.trim() ? ['instructions'] : []),
    ...(p.model ? [p.model] : []),
    ...count(p.agents.length, 'agent'),
    ...count(serverCount(p.mcp), 'MCP server'),
    ...count(p.skills.length, 'skill'),
    ...count(p.savers.length, 'token saver'),
    ...count(rules(p.deny), 'blocked rule'),
    ...count(rules(p.allow), 'allowed rule'),
    ...(p.hooks.trim() ? ['hooks'] : []),
    ...(p.check ? ['done check'] : []),
    ...(p.setup ? ['setup command'] : [])
  ]
}
export const profileSummary = (p: ProfileInput): string => profileParts(p).join(' · ') || 'Nothing set yet'

/** The profile of a new session (Claude Code and Ollama). Says what the chosen one does, and leads to the editor. */
export function ProfilePicker({ id, profiles, value, onChange, onManage }: { id: string; profiles: ProfileView[]; value: string; onChange: (id: string) => void; onManage?: () => void }) {
  const chosen = profiles.find((p) => p.id === value)
  return (
    <>
      <label htmlFor={id}>
        Profile <span className="optional">optional · your instructions, tools and guardrails</span>
      </label>
      {profiles.length > 0 && (
        <select id={id} value={chosen?.id ?? ''} onChange={(e) => onChange(e.target.value)}>
          <option value="">None</option>
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      )}
      <p className="muted small">
        {chosen ? `Adds: ${profileSummary(chosen)}.` : profiles.length ? 'Your normal setup.' : 'Save a setup once and pick it here.'}
        {chosen && (chosen.setup || chosen.check) ? ' Its commands replace the ones under More options.' : ''}{' '}
        {onManage && (
          <button type="button" className="link" onClick={onManage}>
            {profiles.length ? 'Manage profiles' : 'Create a profile'}
          </button>
        )}
      </p>
    </>
  )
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
          <p className="muted">A profile is your own setup on top of Claude Code for one kind of work, such as “Backend” or “Code review”: what it should do, which tools it has and what it must never do. Make one, then pick it in New session.</p>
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
              <span className="chips">
                {profileParts(p).map((part) => (
                  <span key={part} className="tag">
                    {part}
                  </span>
                ))}
                {!profileParts(p).length && <span className="muted">Nothing set yet</span>}
              </span>
              <span className="muted">
                {p.backupTeam ? `${p.backupError ? 'Not backed up' : 'Backed up'} to ${teams.find((t) => t.id === p.backupTeam)?.name ?? 'a team you left'}` : ''}
              </span>
              {p.backupError && <span className="error">{p.backupError}</span>}
            </div>
            <div className="row">
              <button onClick={() => setEditing(p)}>Edit</button>
              <button className="ghost" onClick={() => setEditing({ ...p, id: undefined, title: `${p.title} copy`.slice(0, PROFILE_LIMITS.title), backupTeam: undefined })}>
                Duplicate
              </button>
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
        if (at < 0) throw new Error(`Variables: write "${l.trim()}" as NAME=value.`)
        return [l.slice(0, at).trim(), l.slice(at + 1).trim()]
      })
  )

/** Common things to block, one click each. */
export const BLOCKS = [
  { label: 'Force push', rules: ['Bash(git push --force:*)', 'Bash(git push -f:*)'] },
  { label: 'Reading .env files', rules: ['Read(./.env)', 'Read(./.env.*)'] },
  { label: 'Web access', rules: ['WebFetch', 'WebSearch'] }
]

type Tab = 'instructions' | 'tools' | 'guardrails'

function Editor({ initial, teams, onClose, onSaved }: { initial: ProfileInput; teams: ProfilesView['backupTeams']; onClose: () => void; onSaved: (v: ProfilesView) => void }) {
  const [p, setP] = useState<ProfileInput>(initial)
  const [env, setEnv] = useState(envText(initial.env))
  const [rows, setRows] = useState<McpRow[] | null>(() => toRows(initial.mcp))
  const [rawMcp, setRawMcp] = useState(() => toRows(initial.mcp) === null)
  const [tab, setTab] = useState<Tab>('instructions')
  const [agents, setAgents] = useState<AgentHubView['agents']>([])
  const [savers, setSavers] = useState<SaverInfo[]>([])
  const [busy, setBusy] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [dirty, setDirty] = useState(!initial.id && !!initial.title)
  const [error, setError] = useState('')
  useEffect(() => void window.api.agentHub().then((v) => setAgents(v?.agents ?? [])), [])
  useEffect(() => void window.api.savers().then((v) => setSavers(v?.catalog ?? [])), [])
  const set = (patch: Partial<ProfileInput>) => (setDirty(true), setP((cur) => ({ ...cur, ...patch })))
  const good = teams.filter((t) => !t.why)
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id))
  const close = () => (dirty ? setDiscard(true) : onClose())
  const editRows = (next: McpRow[]) => (setDirty(true), setRows(next))
  const switchMcp = () => {
    setError('')
    try {
      if (!rawMcp) {
        set({ mcp: fromRows(rows ?? []) })
        setRawMcp(true)
      } else {
        const next = toRows(p.mcp)
        if (!next) return setError('MCP servers: this is not valid JSON yet.')
        setRows(next)
        setRawMcp(false)
      }
    } catch (e) {
      setError(reason(e))
    }
  }
  const addSkill = async () => {
    setError('')
    try {
      const skill = await window.api.pickProfileSkill()
      if (skill) set({ skills: [...p.skills.filter((s) => s.name !== skill.name), skill] })
    } catch (e) {
      setError(reason(e))
    }
  }
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      onSaved(await window.api.saveProfile({ ...p, mcp: rawMcp ? p.mcp : fromRows(rows ?? []), env: readEnv(env) }))
    } catch (e) {
      const why = reason(e)
      // Open the part the problem is in.
      if (why.startsWith('MCP') || /skill/i.test(why)) setTab('tools')
      else if (why.startsWith('Hooks') || /variable|secret|PATH|AGENTDECK/i.test(why)) setTab('guardrails')
      else if (/instructions|model/i.test(why)) setTab('instructions')
      setError(why)
      setBusy(false)
    }
  }
  const counts: Record<Tab, number> = {
    instructions: (p.instructions.trim() ? 1 : 0) + (p.model ? 1 : 0) + p.agents.length,
    tools: (rawMcp ? serverCount(p.mcp) : (rows?.length ?? 0)) + p.skills.length + p.savers.length,
    guardrails: rules(p.deny) + rules(p.allow) + [p.hooks, p.check, p.setup, env].filter((x) => x.trim()).length
  }
  const blocked = (b: (typeof BLOCKS)[number]) => b.rules.every((r) => p.deny.includes(r))
  return (
    <Modal title={initial.id ? `Edit ${initial.title}` : 'New profile'} onClose={close}>
      <label htmlFor="pf-title">Name</label>
      <input id="pf-title" autoFocus value={p.title} maxLength={PROFILE_LIMITS.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Backend, or Code review" />
      <div className="tabs profile-tabs" role="tablist" aria-label="Parts of the profile">
        {(
          [
            ['instructions', 'Instructions'],
            ['tools', 'Tools'],
            ['guardrails', 'Guardrails']
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
            {label}
            {counts[id] > 0 && <span className="tag">{counts[id]}</span>}
          </button>
        ))}
      </div>

      {tab === 'instructions' && (
        <div role="tabpanel" className="profile-panel">
          <label htmlFor="pf-how">What should the agent always do?</label>
          <textarea
            id="pf-how"
            rows={8}
            value={p.instructions}
            maxLength={PROFILE_LIMITS.instructions}
            onChange={(e) => set({ instructions: e.target.value })}
            placeholder={'e.g. You work on the API. Write a failing test before a fix.\nKeep changes small and explain trade-offs.'}
          />
          <p className="muted small">Added to the agent’s own instructions. A conversation you resume keeps the ones it started with until it is compacted.</p>
          <label>Model</label>
          <div className="row field-row">
            <ModelPicker agent="claude" value={p.model} onChange={(model) => set({ model })} />
          </div>
          <fieldset className="agent-tools">
            <legend>Your agents</legend>
            {!agents.length && <p className="muted small">You have none yet. Make reviewers and helpers in Tools → Agents, then add them here.</p>}
            {agents.map((a) => (
              <label key={a.id} className="check-row">
                <input type="checkbox" checked={p.agents.includes(a.id)} onChange={(e) => set({ agents: toggle(p.agents, a.id, e.target.checked) })} />
                {a.title} <span className="optional">{a.when}</span>
              </label>
            ))}
            {agents.length > 0 && (
              <>
                <label htmlFor="pf-reviewer">Who checks the work before it is called done?</label>
                <select id="pf-reviewer" value={p.reviewer} onChange={(e) => set({ reviewer: e.target.value })}>
                  <option value="">Nobody by default</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title}
                    </option>
                  ))}
                </select>
                <RivalModelTip claudeOnly />
              </>
            )}
          </fieldset>
        </div>
      )}

      {tab === 'tools' && (
        <div role="tabpanel" className="profile-panel">
          <h3>MCP servers</h3>
          <p className="muted small">Extra tools the agent can call. Added to the ones you already have.</p>
          {rawMcp ? (
            <textarea
              aria-label="MCP servers as JSON"
              rows={8}
              spellCheck={false}
              value={p.mcp}
              onChange={(e) => set({ mcp: e.target.value })}
              placeholder={'{"mcpServers": {"docs": {"command": "npx", "args": ["-y", "docs-server"]}}}'}
            />
          ) : (
            (rows ?? []).map((r, i) => (
              <div key={i} className="row profile-server">
                <input aria-label={`Server ${i + 1} name`} placeholder="name" value={r.name} onChange={(e) => editRows(rows!.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <input
                  aria-label={`Server ${i + 1} command or address`}
                  className="mono"
                  spellCheck={false}
                  placeholder="npx -y docs-server, or https://…"
                  value={r.target}
                  onChange={(e) => editRows(rows!.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)))}
                />
                <button type="button" className="icon-button" aria-label={`Remove server ${i + 1}`} title="Remove" onClick={() => editRows(rows!.filter((_, j) => j !== i))}>
                  <Icon name="close" size={12} />
                </button>
              </div>
            ))
          )}
          <div className="row">
            {!rawMcp && (
              <button type="button" className="link" onClick={() => editRows([...(rows ?? []), { name: '', target: '', rest: {} }])}>
                Add a server
              </button>
            )}
            <button type="button" className="link quiet" onClick={switchMcp}>
              {rawMcp ? 'Back to the form' : 'Edit as JSON (variables, headers)'}
            </button>
          </div>
          {serverCount(p.mcp) + (rows?.length ?? 0) > 0 && (
            <label className="check-row">
              <input type="checkbox" checked={p.strictMcp} onChange={(e) => set({ strictMcp: e.target.checked })} />
              Use only these servers <span className="optional">leaves out the ones you and the project set up</span>
            </label>
          )}

          <h3>Skills</h3>
          <p className="muted small">A skill is a folder with a SKILL.md. It is copied into the profile as text; hooks and pre-approved tools it declares are taken out.</p>
          {p.skills.map((s) => (
            <div key={s.name} className="row profile-skill">
              <span>
                {s.name} <span className="optional">{s.description}</span>
              </span>
              <button type="button" className="icon-button" aria-label={`Remove skill ${s.name}`} title="Remove" onClick={() => set({ skills: p.skills.filter((x) => x.name !== s.name) })}>
                <Icon name="close" size={12} />
              </button>
            </div>
          ))}
          <button type="button" className="link" disabled={p.skills.length >= PROFILE_LIMITS.skills} onClick={() => void addSkill()}>
            Add a skill folder…
          </button>
          {savers.length > 0 && (
            <fieldset className="agent-tools">
              <legend>Token savers: shorter answers, fewer tokens</legend>
              {savers.map((s) => (
                <label key={s.id} className="check-row">
                  <input type="checkbox" checked={p.savers.includes(s.id)} onChange={(e) => set({ savers: toggle(p.savers, s.id, e.target.checked) })} />
                  <span className="nowrap">{s.title}</span> <span className="optional">{s.needs}</span>
                </label>
              ))}
            </fieldset>
          )}
        </div>
      )}

      {tab === 'guardrails' && (
        <div role="tabpanel" className="profile-panel">
          <h3>Never allowed</h3>
          <div className="row">
            {BLOCKS.map((b) => (
              <button
                key={b.label}
                type="button"
                className={`chip${blocked(b) ? ' on' : ''}`}
                aria-pressed={blocked(b)}
                onClick={() => set({ deny: blocked(b) ? p.deny.filter((r) => !b.rules.includes(r)) : [...p.deny.filter((r) => r.trim() && !b.rules.includes(r)), ...b.rules] })}
              >
                {b.label}
              </button>
            ))}
          </div>
          <textarea aria-label="Blocked rules, one per line" rows={Math.min(10, Math.max(3, p.deny.length + 1))} spellCheck={false} value={p.deny.join('\n')} onChange={(e) => set({ deny: lines(e.target.value) })} placeholder="Or write rules, one per line: Bash(rm -rf:*)" />
          <label htmlFor="pf-check">The work is done only when this passes</label>
          <input id="pf-check" className="mono" value={p.check} onChange={(e) => set({ check: e.target.value })} placeholder="e.g. npm test" />
          <label htmlFor="pf-setup">Run once before the agent starts</label>
          <input id="pf-setup" className="mono" value={p.setup} onChange={(e) => set({ setup: e.target.value })} placeholder="e.g. npm install" />
          <p className="muted small">Both replace the project’s own commands. A failing check goes back to the agent, three times at most.</p>
          <details className="profile-more" open={!!(initial.allow.length || initial.hooks || Object.keys(initial.env).length) || undefined}>
            <summary>
              Advanced <span className="optional">allow without asking, hooks, variables</span>
            </summary>
            <label htmlFor="pf-allow">Runs without asking you (one rule per line)</label>
            <textarea id="pf-allow" rows={3} spellCheck={false} value={p.allow.join('\n')} onChange={(e) => set({ allow: lines(e.target.value) })} placeholder="Bash(npm test:*)" />
            <label htmlFor="pf-hooks">Hooks (JSON, as in Claude Code’s settings)</label>
            <textarea id="pf-hooks" rows={5} spellCheck={false} value={p.hooks} onChange={(e) => set({ hooks: e.target.value })} placeholder={'{"PostToolUse": [{"matcher": "Edit", "hooks": [{"type": "command", "command": "npx prettier --write ."}]}]}'} />
            <label htmlFor="pf-env">Variables (NAME=value, never a key or password)</label>
            <textarea id="pf-env" rows={2} spellCheck={false} value={env} onChange={(e) => (setDirty(true), setEnv(e.target.value))} placeholder="NODE_ENV=test" />
          </details>
        </div>
      )}

      <div className="profile-foot">
        {good.length > 0 || p.backupTeam ? (
          <div className="row">
            <label className="check-row">
              <input type="checkbox" checked={!!p.backupTeam} onChange={(e) => set({ backupTeam: e.target.checked ? good[0]?.id : undefined })} />
              Also back it up to a team server <span className="optional">only you can read it there</span>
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
          </div>
        ) : (
          <p className="muted small">{teams[0]?.why ? `Kept on this computer. ${teams[0].name}: ${teams[0].why}` : 'Kept on this computer.'}</p>
        )}
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        <div className="row end">
          {!p.title.trim() && <span className="muted small">Give it a name to save.</span>}
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!p.title.trim() || busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save profile'}
          </button>
        </div>
      </div>
      {discard && (
        <ConfirmDialog title="Discard your changes?" confirmLabel="Discard" danger onCancel={() => setDiscard(false)} onConfirm={onClose}>
          <p>What you changed in this profile has not been saved.</p>
        </ConfirmDialog>
      )}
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
