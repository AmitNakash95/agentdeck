import { useState } from 'react'
import { CloneBox } from './CloneBox'
import type { Project } from '../../shared/types'

/**
 * Which project: one you already use, any folder on this computer (Browse), or a new one. A project with no remote yet
 * can be published from here.
 */
export function ProjectPicker({ id, value, projects, recent = [], teamId, onChange, onProjects }: {
  id: string
  value: string
  projects: Project[]
  /** Folders to offer besides the known projects. */
  recent?: string[]
  /** A new project is shared with this team. */
  teamId?: string
  onChange: (path: string) => void
  /** A project was added or published: load the list again. */
  onProjects: () => void
}) {
  const [mode, setMode] = useState<'' | 'new' | 'clone' | 'publish'>('')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [isPrivate, setPrivate] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const current = projects.find((p) => p.path === value)
  const paths = [...new Set([value, ...recent, ...projects.map((p) => p.path)].filter(Boolean))]

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await work()
      onProjects()
    } catch (e) {
      // Electron prefixes errors from the main process; only the reason matters here.
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setBusy(false)
    }
  }
  const browse = () => run(async () => {
    const path = await window.api.pickRepo()
    if (path) onChange(path)
  })
  const create = () => run(async () => {
    const path = await window.api.createProject(name.trim(), teamId || undefined)
    if (!path) return
    onChange(path)
    setName('')
    setMode('')
  })
  const publish = (target: Parameters<typeof window.api.publishProject>[1]) => run(async () => {
    await window.api.publishProject(value, target)
    setMode('')
  })

  return (
    <div className="project-picker">
      <div className="row field-row">
        <select id={id} value={value} title={value} onChange={(e) => (setMode(''), setError(''), onChange(e.target.value))}>
          {!value && <option value="">Choose…</option>}
          {paths.map((p) => <option key={p} value={p}>{`${p.split(/[\\/]/).pop()} · ${p}`}</option>)}
        </select>
        <button type="button" disabled={busy} title="Any git repository on this computer" onClick={() => void browse()}>Browse…</button>
        <button type="button" aria-expanded={mode === 'new'} onClick={() => setMode(mode === 'new' ? '' : 'new')}>New…</button>
        <button type="button" aria-expanded={mode === 'clone'} title="A repository from GitHub" onClick={() => setMode(mode === 'clone' ? '' : 'clone')}>Clone…</button>
      </div>
      {mode === 'clone' && <CloneBox onCloned={(path) => (onChange(path), setMode(''), onProjects())} />}
      {current && !current.published && mode !== 'new' && mode !== 'clone' && (
        <div className="muted small">
          This project is only on this computer.{' '}
          <button type="button" className="link" aria-expanded={mode === 'publish'} onClick={() => setMode(mode === 'publish' ? '' : 'publish')}>Publish it…</button>
        </div>
      )}
      {mode === 'new' && (
        <div className="row field-row">
          <input
            aria-label="New project name"
            placeholder="New project name, e.g. my-app"
            value={name}
            autoFocus
            spellCheck={false}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.preventDefault(), name.trim() && void create())
              // Closes this row only, not the dialog around it and everything typed there.
              if (e.key === 'Escape') (e.stopPropagation(), setMode(''))
            }}
          />
          <button type="button" disabled={!name.trim() || busy} onClick={() => void create()}>Choose where…</button>
        </div>
      )}
      {mode === 'publish' && current && !current.published && (
        <div className="publish">
          <div className="row field-row">
            <label className="check-row">
              <input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} /> Private
            </label>
            <button type="button" disabled={busy} onClick={() => void publish({ kind: 'github', private: isPrivate })}>{busy ? 'Publishing…' : 'Publish to GitHub'}</button>
          </div>
          <div className="muted small">Or, for Bitbucket, GitLab and others: create an empty repository there and paste its address.</div>
          <div className="row field-row">
            <input aria-label="Remote address" placeholder="git@bitbucket.org:you/my-app.git" value={url} spellCheck={false} onChange={(e) => setUrl(e.target.value)} />
            <button type="button" disabled={!url.trim() || busy} onClick={() => void publish({ kind: 'url', url })}>Push there</button>
          </div>
        </div>
      )}
      {error && <div className="warn" role="alert">{error}</div>}
    </div>
  )
}
