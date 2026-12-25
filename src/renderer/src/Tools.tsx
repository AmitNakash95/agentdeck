import { REVIEW_CHANGED, ReviewBadge, ReviewDialog, useReviewCount } from './Review'
import { useEffect, useState } from 'react'
import { Icon, type IconName } from './Icon'
import { ConfirmDialog } from './Confirm'
import { TeamSkills } from './Skills'
import { InitialContextPanel } from './InitialContext'
import { TeamTools } from './TeamTools'
import { Savers } from './Savers'
import { Agents } from './Agents'
import { Profiles } from './Profiles'
import { AGENTS, type ToolDraft, type ToolsView, type ToolSuggestion } from '../../shared/types'

/** `code` spans in suggestion text. */
export function Ticks({ text }: { text: string }) {
  return (
    <>
      {text.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : <span key={i}>{part}</span>))}
    </>
  )
}

const PATTERN_ICON: Record<ToolSuggestion['pattern'], IconName> = {
  sequence: 'repeat',
  heavy: 'bolt',
  fixloop: 'tools',
  orientation: 'book',
  risky: 'shield'
}

const PATTERN: Record<ToolSuggestion['pattern'], string> = {
  sequence: 'Repeated steps',
  heavy: 'Long output',
  fixloop: 'Fix loop',
  orientation: 'Same first reads',
  risky: 'Guard'
}

function saving(s: ToolSuggestion): string {
  if (s.pattern === 'risky') return 'Safety'
  const parts = []
  if (s.saving.tokens >= 1000) parts.push(`about ${Math.round(s.saving.tokens / 100) / 10}k tokens`)
  else if (s.saving.tokens > 0) parts.push(`about ${s.saving.tokens} tokens`)
  if (s.saving.minutes >= 1) parts.push(`${Math.round(s.saving.minutes)} min`)
  return parts.length ? `${parts.join(' · ')} so far` : ''
}

const ago = (t?: number) => {
  if (!t) return 'not yet'
  const m = Math.round((Date.now() - t) / 60000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`
}

export type ToolsTab = 'ideas' | 'profiles' | 'agents' | 'team' | 'savers' | 'skills' | 'context' | 'review'

export function ToolsPanel({ tab = 'ideas', onAddTeam }: { tab?: ToolsTab; onAddTeam?: () => void }) {
  const waiting = useReviewCount()
  const [view, setView] = useState<ToolsView | null>(null)
  const [busy, setBusy] = useState(false)
  const [sub, setSub] = useState<ToolsTab>(tab)
  useEffect(() => setSub(tab), [tab])
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState<ToolsView['accepted'][number] | null>(null)
  useEffect(() => {
    void window.api.tools().then((v) => (v.scannedAt ? setView(v) : scan()))
    const t = setInterval(() => void window.api.tools().then(setView), 30_000)
    return () => clearInterval(t)
  }, [])
  const scan = async () => {
    setBusy(true)
    setError('')
    try {
      setView(await window.api.scanTools())
    } catch (e) {
      setError(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setBusy(false)
    }
  }
  const act = async (p: Promise<ToolsView>) => {
    setError('')
    try {
      setView(await p)
    } catch (e) {
      setError(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
  }

  return (
    <div className="dash tools">
      <header className="dash-head">
        <div>
          <h1>Tools</h1>
          {sub === 'profiles' && <p className="muted">Your own setups on top of Claude Code, kept on this computer. Pick one in New session.</p>}
          {sub === 'agents' && (
            <p className="muted">
              Your own reviewers and helpers, kept on this computer. Each run reports every item on its checklist.
            </p>
          )}
          {sub === 'ideas' && (
            <p className="muted">
              Ideas from work your agents keep repeating, found in the sessions AgentDeck started (Claude Code and Codex). Read on this
              computer; nothing is uploaded.
            </p>
          )}
        </div>
        {sub === 'ideas' && (
        <div className="tools-scan">
          <span className="muted">
            {view ? `${view.sessionsRead} session${view.sessionsRead === 1 ? '' : 's'} read · ${ago(view.scannedAt)}` : 'Reading…'}
          </span>
          <button onClick={() => void scan()} disabled={busy}>
            <Icon name="restart" size={14} />
            {busy ? 'Looking…' : 'Look again'}
          </button>
        </div>
        )}
      </header>
      <div className="tabs tools-tabs" role="tablist" aria-label="Tools">
        {(
          [
            ['ideas', 'Ideas', 'sparkles'],
            ['profiles', 'Profiles', 'shield'],
            ['agents', 'Agents', 'agent'],
            ['team', 'Team tools', 'tools'],
            ['savers', 'Token savers', 'bolt'],
            ['skills', 'Skills', 'book'],
            ['context', 'Initial context', 'document'],
            ['review', 'Lesson review', 'bulb']
          ] as const
        ).map(([id, label, icon]) => (
          <button key={id} role="tab" aria-selected={sub === id} className={sub === id ? 'on' : ''} onClick={() => setSub(id)}>
            <Icon name={icon} size={14} />
            {label}
            {id === 'review' && <ReviewBadge count={waiting} />}
          </button>
        ))}
      </div>
      {sub === 'review' && <ReviewDialog inline onClose={() => undefined} onChanged={() => window.dispatchEvent(new Event(REVIEW_CHANGED))} />}
      {sub === 'ideas' && error && <div className="error">{error}</div>}

      {sub === 'ideas' && (
        <>
      <section className="tools-list" aria-label="Suggestions">
        {view && view.suggestions.length === 0 && (
          <div className="panel tools-empty">
            <Icon name="tools" size={22} className="accent" />
            <strong>No ideas right now</strong>
            <p className="muted">
              A suggestion appears when agents do the same steps in at least three sessions on a project, keep reading the same long output,
              fail and fix a command the same way, or try something you stopped. At most two per project at a time.
            </p>
          </div>
        )}
        {view?.suggestions.map((s) => (
          <Suggestion key={s.id} s={s} onAccept={(d) => act(window.api.acceptTool(s.id, d))} onDismiss={() => act(window.api.dismissTool(s.id))} />
        ))}
      </section>

      {view && view.accepted.length > 0 && (
        <section className="panel" aria-labelledby="tools-on">
          <header>
            <h2 id="tools-on">
              <Icon name="check" size={15} />
              In use
            </h2>
            <span className="muted">
              Your sessions on each project get these in <code>.agentdeck/</code>: commands in <code>bin/</code>, and{' '}
              <code>TOOLS.md</code> telling agents about them.
            </span>
          </header>
          <div className="panel-body">
            {view.accepted.map((t) => (
              <div key={t.id} className="row-item static">
                <Icon name={t.type === 'command' ? 'terminal' : 'book'} size={16} className="muted-icon" />
                <span className="row-main">
                  <strong>{t.type === 'command' ? <code>.agentdeck/bin/{t.name}</code> : t.description}</strong>
                  <span className="muted">
                    {t.repoName} · {PATTERN[t.pattern]}
                  </span>
                </span>
                <button className="ghost" onClick={() => setRemoving(t)}>
                  Remove…
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
        </>
      )}
      {sub === 'profiles' && <Profiles />}
      {sub === 'agents' && <Agents />}
      {sub === 'team' && <TeamTools mine={view?.accepted ?? []} version={view?.accepted.length ?? 0} onAddTeam={onAddTeam} />}
      {sub === 'savers' && <Savers />}
      {sub === 'skills' && <TeamSkills onAddTeam={onAddTeam} />}
      {sub === 'context' && <InitialContextPanel />}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.type === 'command' ? removing.name : 'this note'}?`}
          confirmLabel="Remove"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => (setRemoving(null), act(window.api.removeTool(removing.id)))}
        >
          <p>New and running sessions on {removing.repoName} stop getting it. A copy already shared with a team stays with the team.</p>
        </ConfirmDialog>
      )}
      {sub === 'ideas' && <p className="muted tools-foot">A tool you accept is on for your sessions only, until you share it with a team.</p>}
    </div>
  )
}

function Suggestion({ s, onAccept, onDismiss }: { s: ToolSuggestion; onAccept: (d: ToolDraft) => Promise<void>; onDismiss: () => void }) {
  const [name, setName] = useState(s.draft.name)
  const [content, setContent] = useState(s.draft.content)
  const [open, setOpen] = useState(false)
  const command = s.draft.type === 'command'
  return (
    <article className="panel suggestion" aria-labelledby={`sg-${s.id}`}>
      <header>
        <div className="sg-top">
          <span className={`sg-kind ${s.pattern}`}>
            <Icon name={PATTERN_ICON[s.pattern]} size={12} />
            {PATTERN[s.pattern]}
          </span>
          <span className="muted">{s.repoName}</span>
          <span className="sg-save">{saving(s)}</span>
        </div>
        <h2 id={`sg-${s.id}`}>
          <Ticks text={s.title} />
        </h2>
        <span className="muted">
          <Ticks text={s.why} />
        </span>
      </header>
      <div className="sg-body">
        <details>
          <summary>
            Seen in {s.sessions} session{s.sessions === 1 ? '' : 's'}
          </summary>
          <ul className="sg-evidence">
            {s.evidence.map((e) => (
              <li key={e.sessionId}>
                <span className="muted">
                  {e.title} · {AGENTS[e.agent].label} · {e.at ? new Date(e.at).toLocaleDateString() : ''}
                </span>
                <pre>{e.steps.join('\n')}</pre>
              </li>
            ))}
          </ul>
        </details>
        {command ? (
          <>
            <label htmlFor={`sg-name-${s.id}`}>Command</label>
            <div className="sg-name">
              <code>.agentdeck/bin/</code>
              <input id={`sg-name-${s.id}`} value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} />
            </div>
          </>
        ) : null}
        <button className="link" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Hide' : command ? 'Review the script' : 'Review the note'}
        </button>
        {open && (
          <textarea
            className="sg-draft"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={Math.min(16, content.split('\n').length + 1)}
            spellCheck={false}
            aria-label={command ? 'Script' : 'Note for agents'}
          />
        )}
        <p className="muted sg-what">
          {command
            ? 'Use it: agents on this project see it in .agentdeck/TOOLS.md and can run it. Nothing runs on its own.'
            : 'Use it: this note goes into .agentdeck/TOOLS.md, which agents on this project read first.'}
        </p>
        <div className="row end">
          <button className="ghost" onClick={onDismiss}>
            <Icon name="close" size={13} />
            Not useful
          </button>
          <button className="primary" onClick={() => void onAccept({ ...s.draft, name, content })}>
            <Icon name="check" size={14} />
            Use it
          </button>
        </div>
      </div>
    </article>
  )
}
