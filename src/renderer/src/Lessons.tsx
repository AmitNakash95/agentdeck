import { CopyList } from './Profiles'
import { useEffect, useState } from 'react'
import { Ticks } from './Tools'
import { Icon } from './Icon'
import type { BackupStatus, ImportPreview, TeamSkillsView, ImportReview, Settings, TeamSummary, TeamTool, ToolImportChoice, ToolImportReview } from '../../shared/types'

type Choice = 'keep' | 'replace' | 'both'

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short'
      })
    : 'never'
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Settings → Lessons: export, import, scheduled backups. */
export function LessonsSection({
  settings,
  set,
  onImport
}: {
  settings: Settings
  set: (p: Partial<Settings>) => void
  onImport: (p: ImportPreview) => void
}) {
  const [status, setStatus] = useState<BackupStatus | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => void window.api.backupStatus().then(setStatus), [settings.backupDir, settings.backupSchedule])

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setNote('')
    try {
      await fn()
    } catch (e) {
      setNote(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="s-lessons">
      <h3 id="s-lessons">
        <Icon name="bulb" size={15} />
        Lessons and tools
      </h3>
      <div className="setting">
        <span className="setting-text">
          <span className="setting-label">Backup</span>
          <span className="setting-hint">
            Every lesson from every team, and the tools you use, in one Markdown file. People and AI agents can read it as is; AgentDeck can import it later.
          </span>
        </span>
        <span className="row">
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const r = await window.api.exportLessons()
                if (r)
                  setNote(
                    `Saved ${plural(r.lessons, 'lesson')}${r.tools ? ` and ${plural(r.tools, 'tool')}` : ''} to ${r.file}` +
                      (r.incomplete.length ? `. Not complete: ${r.incomplete.join('; ')}.` : '')
                  )
              })
            }
          >
            <Icon name="upload" size={14} />
            Export…
          </button>
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const p = await window.api.openBackup()
                if (p) onImport(p)
              })
            }
          >
            <Icon name="download" size={14} />
            Import…
          </button>
        </span>
      </div>
      {note && (
        <p className="setting-hint section-hint" role="status">
          {note}
        </p>
      )}
      <div className="setting">
        <span className="setting-text">
          <span className="setting-label">Automatic backups</span>
          <span className="setting-hint">
            {settings.backupSchedule === 'off'
              ? 'Off. Turn on to keep backups in a folder you choose. Pick a git repository (a private one) to keep every version, pushed for you.'
              : status?.git
                ? `Versioned with git: each change is a commit, pushed to origin. Last: ${when(status?.lastAt ?? null)}.`
                : `Keeps the newest ${settings.backupKeep}. Last: ${when(status?.lastAt ?? null)}.`}
            {status?.git && status.gitNote && <span> {status.gitNote}</span>}
            {status?.lastError && <span className="error-text"> Last attempt failed: {status.lastError}</span>}
            {!!status?.incomplete?.length && (
              <span className="error-text"> The last backup is not complete ({status.incomplete.join('; ')}); it is tried again every 6 hours.</span>
            )}
          </span>
        </span>
        <div className="tabs" role="radiogroup" aria-label="Automatic backups">
          {(['off', 'daily', 'weekly'] as const).map((v) => (
            <button
              key={v}
              role="radio"
              aria-checked={settings.backupSchedule === v}
              className={settings.backupSchedule === v ? 'on' : ''}
              onClick={() => set({ backupSchedule: v })}
            >
              {v === 'off' ? 'Off' : v === 'daily' ? 'Daily' : 'Weekly'}
            </button>
          ))}
        </div>
      </div>
      {settings.backupSchedule !== 'off' && (
        <div className="setting">
          <span className="setting-text">
            <span className="setting-label">Folder</span>
            <span className="setting-hint path">{status?.dir ?? '…'}</span>
          </span>
          <span className="row">
            <button disabled={busy} onClick={() => void window.api.chooseBackupDir().then(() => window.api.backupStatus().then(setStatus))}>
              Change…
            </button>
            <button disabled={busy} onClick={() => void run(async () => setStatus(await window.api.backupNow()))}>
              <Icon name="archive" size={14} />
              Back up now
            </button>
          </span>
        </div>
      )}
      {settings.backupSchedule !== 'off' && (
        <label className="setting">
          <span className="setting-text">
            <span className="setting-label">Keep versions in git</span>
            <span className="setting-hint">
              When the folder is a git repository: one file, a commit each time something changed, pushed to its origin. Use a private
              repository; AgentDeck does not push to one GitHub reports as public.
              {settings.backupGit && status && !status.git && ' This folder is not a git repository, so dated copies are kept instead.'}
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="switch"
            checked={settings.backupGit}
            onChange={(e) => void Promise.resolve(set({ backupGit: e.target.checked })).then(() => window.api.backupStatus().then(setStatus))}
          />
        </label>
      )}
    </section>
  )
}

/** Import: choose where each team in the file goes, then decide every conflict. Nothing is written before Import. */
export function ImportFlow({ preview, onDone }: { preview: ImportPreview; onDone: () => void }) {
  const [teams, setTeams] = useState<TeamSummary[]>([])
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [reviews, setReviews] = useState<ImportReview[] | null>(null)
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [toolReview, setToolReview] = useState<ToolImportReview | null>(null)
  const [toolChoices, setToolChoices] = useState<Record<string, ToolImportChoice>>({})
  // Skills: backup key → your team id ('' skips it).
  const [skillTargets, setSkillTargets] = useState<Record<number, string> | null>(null)
  const [skillTeams, setSkillTeams] = useState<TeamSkillsView[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')

  useEffect(() => {
    void window.api.teams().then((v) => {
      setTeams(v.teams)
      // Same team id (this computer), else same name, else Personal.
      const m: Record<string, string> = {}
      for (const t of preview.teams)
        m[t.id] = (v.teams.find((x) => x.id === t.id) ?? v.teams.find((x) => x.name === t.name) ?? v.teams[0])?.id ?? ''
      setMapping(m)
    })
  }, [preview])

  const guard = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))
    } finally {
      setBusy(false)
    }
  }

  const conflicts =
    reviews?.flatMap((r) =>
      r.conflicts.map((c) => ({
        ...c,
        canReplace: r.canReplace,
        toName: r.toName
      }))
    ) ?? []
  const setAll = (c: Choice) => setChoices(Object.fromEntries(conflicts.map((x) => [x.id, c === 'replace' && !x.canReplace ? 'keep' : c])))

  if (result) {
    return (
      <>
        <h2>Imported</h2>
        <p>{result}</p>
        <div className="row end">
          <button className="primary" autoFocus onClick={onDone}>
            Done
          </button>
        </div>
      </>
    )
  }

  if (!reviews) {
    return (
      <>
        <h2><Icon name="bulb" size={16} />Import lessons</h2>
        <p className="muted">
          {preview.file.split(/[\\/]/).pop()} · exported {when(preview.exportedAt || null)}
        </p>
        <p>Choose where each team's lessons go. Nothing changes until you confirm on the next step.</p>
        <div className="import-map">
          {preview.teams.map((t) => (
            <label key={t.id} className="setting">
              <span className="setting-text">
                <span className="setting-label">{t.name}</span>
                <span className="setting-hint">{plural(t.count, 'lesson')} in the backup</span>
              </span>
              <select value={mapping[t.id] ?? ''} onChange={(e) => setMapping({ ...mapping, [t.id]: e.target.value })}>
                <option value="">Skip</option>
                {teams.map((x) => (
                  <option key={x.id} value={x.id}>
                    Into {x.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {preview.tools > 0 && (
            <div className="setting">
              <span className="setting-text">
                <span className="setting-label">Tools</span>
                <span className="setting-hint">{plural(preview.tools, 'tool')} in the backup: you choose which to add on the next step</span>
              </span>
            </div>
          )}
          {preview.skills.length > 0 && (
            <div className="setting">
              <span className="setting-text">
                <span className="setting-label">Skills</span>
                <span className="setting-hint">{plural(preview.skills.length, 'skill')} in the backup: you choose where each goes on the next step</span>
              </span>
            </div>
          )}
        </div>
        {error && <div className="error">{error}</div>}
        <div className="row end">
          <button onClick={onDone}>Cancel</button>
          <button
            className="primary"
            disabled={busy || (!Object.values(mapping).some(Boolean) && preview.tools === 0 && preview.skills.length === 0)}
            onClick={() =>
              void guard(async () => {
                const r = await window.api.reviewImport(preview.file, mapping)
                setReviews(r)
                setChoices(Object.fromEntries(r.flatMap((x) => x.conflicts.map((c) => [c.id, 'keep' as Choice]))))
                if (preview.skills.length > 0) {
                  const v = await window.api.skills()
                  const ok = v.teams.filter((t) => t.supported && !t.error)
                  setSkillTeams(ok)
                  const same = (t: TeamSkillsView, s: ImportPreview['skills'][number]) =>
                    t.skills.some((x) => x.status === 'approved' && x.name === s.name && JSON.stringify(x.files) === JSON.stringify(s.files))
                  setSkillTargets(
                    Object.fromEntries(
                      preview.skills.map((s) => {
                        const t = ok.find((x) => x.teamId === s.teamId) ?? ok[0]
                        return [s.key, t && !same(t, s) ? t.teamId : '']
                      })
                    )
                  )
                }
                if (preview.tools > 0) {
                  const t = await window.api.reviewToolImport(preview.file)
                  setToolReview(t)
                  setToolChoices(
                    Object.fromEntries([
                      ...t.added.map((x) => [x.id, 'add' as ToolImportChoice]),
                      ...t.conflicts.map((c) => [c.id, 'keep' as ToolImportChoice])
                    ])
                  )
                }
              })
            }
          >
            {busy ? 'Comparing…' : 'Next'}
          </button>
        </div>
      </>
    )
  }

  const added = reviews.reduce((n, r) => n + r.added, 0)
  const unchanged = reviews.reduce((n, r) => n + r.unchanged, 0)
  const toolsChanging =
    Object.values(toolChoices).some((c) => c === 'add' || c === 'replace' || c === 'both') || Object.values(skillTargets ?? {}).some(Boolean)
  return (
    <>
      <h2>Import</h2>
      <ul className="import-summary">
        {reviews.map((r) => (
          <li key={r.from + r.to}>
            <strong>{r.toName}</strong>: {plural(r.added, 'new lesson')}, {r.unchanged} already there
            {r.conflicts.length ? `, ${plural(r.conflicts.length, 'conflict')}` : ''}
          </li>
        ))}
        {toolReview && (
          <li>
            <strong>Tools</strong>: {plural(toolReview.added.length, 'new tool')}, {toolReview.unchanged} already here
            {toolReview.conflicts.length ? `, ${plural(toolReview.conflicts.length, 'conflict')}` : ''}
          </li>
        )}
      </ul>
      {conflicts.length > 0 && (
        <>
          <div className="row conflict-head">
            <p>
              {conflicts.length === 1 ? 'One lesson was' : `${conflicts.length} lessons were`} changed since this backup. Choose which
              version to keep.
            </p>
            <span className="row">
              <button onClick={() => setAll('keep')}>Keep all current</button>
              <button onClick={() => setAll('replace')}>Use all from backup</button>
            </span>
          </div>
          <div className="conflicts">
            {conflicts.map((c) => (
              <fieldset key={c.id} className="conflict">
                <legend>
                  {c.repo.split('/').pop()} · {c.toName}
                </legend>
                <div className="versions">
                  <div>
                    <span className="muted">
                      Current · {c.current.author}, {c.current.createdAt.slice(0, 10)}
                    </span>
                    <p>{c.current.text}</p>
                  </div>
                  <div>
                    <span className="muted">
                      Backup · {c.backup.author}, {c.backup.createdAt.slice(0, 10)}
                    </span>
                    <p>{c.backup.text}</p>
                  </div>
                </div>
                <div className="tabs" role="radiogroup" aria-label="Which version to keep">
                  {(
                    [
                      ['keep', 'Keep current'],
                      ['replace', 'Use backup'],
                      ['both', 'Keep both']
                    ] as [Choice, string][]
                  ).map(([v, label]) => (
                    <button
                      key={v}
                      role="radio"
                      aria-checked={choices[c.id] === v}
                      className={choices[c.id] === v ? 'on' : ''}
                      disabled={v === 'replace' && !c.canReplace}
                      title={
                        v === 'replace' && !c.canReplace ? 'Only the team admin can overwrite a lesson. Keep both instead.' : undefined
                      }
                      onClick={() => setChoices({ ...choices, [c.id]: v })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        </>
      )}
      {toolReview && (toolReview.added.length > 0 || toolReview.conflicts.length > 0) && (
        <ToolsImport review={toolReview} choices={toolChoices} setChoices={setToolChoices} />
      )}
      {skillTargets && preview.skills.length > 0 && (
        <SkillsImport skills={preview.skills} teams={skillTeams} targets={skillTargets} setTargets={setSkillTargets} />
      )}
      <AgentsImport key={preview.file} file={preview.file} agents={preview.agents ?? []} />
      <ProfilesImport key={`profiles-${preview.file}`} file={preview.file} profiles={preview.profiles ?? []} />
      {error && <div className="error">{error}</div>}
      <div className="row end">
        <button onClick={() => setReviews(null)}>Back</button>
        <button
          className="primary"
          disabled={busy || (added === 0 && !Object.values(choices).some((c) => c !== 'keep') && !toolsChanging)}
          onClick={() =>
            void guard(async () => {
              const sentences: string[] = []
              if (reviews.length) {
                const r = await window.api.applyImport(preview.file, mapping, choices)
                const parts = [`${plural(r.added, 'lesson')} added`]
                if (r.replaced) parts.push(`${r.replaced} replaced`)
                if (r.kept) parts.push(`${r.kept} kept as they were`)
                if (unchanged) parts.push(`${unchanged} already there`)
                sentences.push(parts.join(', ') + '.')
              }
              if (toolReview) {
                const r = await window.api.applyToolImport(preview.file, toolChoices)
                const parts = [`${plural(r.added, 'tool')} added`]
                if (r.replaced) parts.push(`${r.replaced} replaced`)
                if (r.kept) parts.push(`${r.kept} kept as they were`)
                if (toolReview.unchanged) parts.push(`${toolReview.unchanged} already here`)
                sentences.push(parts.join(', ') + '.')
              }
              const picks = Object.entries(skillTargets ?? {})
                .filter(([, teamId]) => teamId)
                .map(([key, teamId]) => ({ key: Number(key), teamId }))
              if (picks.length) {
                const r = await window.api.importSkills(preview.file, picks)
                const parts = []
                if (r.approved) parts.push(`${plural(r.approved, 'skill')} shared`)
                if (r.proposed) parts.push(`${plural(r.proposed, 'skill')} waiting for the admin`)
                sentences.push(parts.join(', ') + '.')
              }
              setResult(`${sentences.join(' ')} Sessions on these projects pick them up now.`)
            })
          }
        >
          {busy ? 'Importing…' : 'Import'}
        </button>
      </div>
    </>
  )
}

/** The backup's tools: new ones to tick, changed ones to settle. Scripts are shown, because they run on this computer. */
function ToolsImport({
  review,
  choices,
  setChoices
}: {
  review: ToolImportReview
  choices: Record<string, ToolImportChoice>
  setChoices: (c: Record<string, ToolImportChoice>) => void
}) {
  const label = (t: TeamTool) => (t.type === 'command' ? `.agentdeck/bin/${t.name}` : 'Note')
  return (
    <section className="tools-import" aria-labelledby="ti-head">
      <h3 id="ti-head"><Icon name="tools" size={15} />Tools</h3>
      <p className="muted">
        A command is a script that runs on this computer when an agent uses it. Read any you did not write before adding it.
      </p>
      {review.added.map((t) => (
        <div key={t.id} className="ti-row">
          <label className="check-row">
            <input
              type="checkbox"
              checked={choices[t.id] === 'add'}
              onChange={(e) => setChoices({ ...choices, [t.id]: e.target.checked ? 'add' : 'skip' })}
            />
            <span>
              <code>{label(t)}</code> · {t.repoName}
              <span className="muted">
                {' · '}
                <Ticks text={t.type === 'command' ? t.description : t.content} />
              </span>
            </span>
          </label>
          {t.type === 'command' && (
            <details>
              <summary>Script</summary>
              <pre className="ti-code">{t.content}</pre>
            </details>
          )}
        </div>
      ))}
      {review.conflicts.map((c) => (
        <fieldset key={c.id} className="conflict">
          <legend>
            <code>{label(c.current)}</code> · {c.current.repoName}
          </legend>
          <div className="versions">
            <div>
              <span className="muted">Current</span>
              <pre className="ti-code">{c.current.content}</pre>
            </div>
            <div>
              <span className="muted">Backup</span>
              <pre className="ti-code">{c.backup.content}</pre>
            </div>
          </div>
          <div className="tabs" role="radiogroup" aria-label="Which version to keep">
            {(
              [
                ['keep', 'Keep current'],
                ['replace', 'Use backup'],
                ['both', 'Keep both']
              ] as [ToolImportChoice, string][]
            ).map(([v, text]) => (
              <button key={v} role="radio" aria-checked={choices[c.id] === v} className={choices[c.id] === v ? 'on' : ''} onClick={() => setChoices({ ...choices, [c.id]: v })}>
                {text}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
    </section>
  )
}

/** The backup's skills: where each goes (a team server; its admin approves as usual), or skip. Files are shown. */
function AgentsImport({ file, agents }: { file: string; agents: NonNullable<ImportPreview['agents']> }) {
  const [picked, setPicked] = useState<string[]>([])
  const [done, setDone] = useState('')
  if (!agents.length) return null
  return (
    <fieldset className="agent-import">
      <legend>Your agents in this backup</legend>
      {agents.map((a) => (
        <label key={a.id} className="check-row">
          <input type="checkbox" checked={picked.includes(a.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, a.id] : picked.filter((x) => x !== a.id))} />
          {a.title} <span className="optional">{a.items} checks</span>
        </label>
      ))}
      <button
        disabled={!picked.length}
        onClick={() =>
          void window.api.importAgents(file, picked).then(
            (n) => setDone(`Restored ${n} agent${n === 1 ? '' : 's'}.${n < picked.length ? ' One whose name you already use was left out.' : ''}`),
            (e: Error) => setDone(e.message)
          )
        }
      >
        Restore agents
      </button>
      {done && <p className="muted">{done}</p>}
    </fieldset>
  )
}

/** The backup's profiles: every command each would run is shown before you restore it. */
function ProfilesImport({ file, profiles }: { file: string; profiles: NonNullable<ImportPreview['profiles']> }) {
  const [picked, setPicked] = useState<string[]>([])
  const [done, setDone] = useState('')
  if (!profiles.length) return null
  return (
    <fieldset className="agent-import">
      <legend>Your profiles in this backup</legend>
      <CopyList copies={profiles} picked={picked} setPicked={setPicked} />
      <button
        disabled={!picked.length}
        onClick={() =>
          void window.api.importProfiles(file, picked).then(
            (n) => setDone(`Restored ${n} profile${n === 1 ? '' : 's'}.${n < picked.length ? ' One whose name you already use was left out.' : ''}`),
            (e: Error) => setDone(e.message)
          )
        }
      >
        Restore profiles
      </button>
      {done && <p className="muted">{done}</p>}
    </fieldset>
  )
}

function SkillsImport({
  skills,
  teams,
  targets,
  setTargets
}: {
  skills: ImportPreview['skills']
  teams: TeamSkillsView[]
  targets: Record<number, string>
  setTargets: (t: Record<number, string>) => void
}) {
  return (
    <section className="tools-import" aria-labelledby="si-head">
      <h3 id="si-head"><Icon name="book" size={15} />Skills</h3>
      <p className="muted">
        {teams.length
          ? 'Each goes to the team you pick. Read any you did not write: agents follow a skill as instructions.'
          : 'Skills need a team server to go to; none of your teams has one, so they are skipped.'}
      </p>
      {skills.map((s) => (
        <div key={s.key} className="ti-row">
          <div className="row si-row">
            <span className="si-name">
              <strong>{s.name}</strong>
              <span className="muted">
                {' · '}
                {s.description || 'no description'} · from {s.teamName}
              </span>
            </span>
            <select value={targets[s.key] ?? ''} onChange={(e) => setTargets({ ...targets, [s.key]: e.target.value })} aria-label={`Where ${s.name} goes`}>
              <option value="">Skip</option>
              {teams.map((t) => (
                <option key={t.teamId} value={t.teamId}>
                  {t.teamName}
                  {t.admin ? '' : ' (admin approves)'}
                </option>
              ))}
            </select>
          </div>
          <details>
            <summary>{s.files.length === 1 ? 'SKILL.md' : `${s.files.length} files`}</summary>
            {s.files.map((f) => (
              <div key={f.path}>
                <span className="muted mono">{f.path}</span>
                <pre className="ti-code">{f.content}</pre>
              </div>
            ))}
          </details>
        </div>
      ))}
    </section>
  )
}
