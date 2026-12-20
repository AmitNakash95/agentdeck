import { useEffect, useState } from 'react'
import type { KnowledgeHit, KnowledgeReviewItem, KnowledgeStatus, Settings } from '../../shared/types'
import { Icon } from './Icon'

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** Settings → Knowledge: the Obsidian vault agents write notes to, and the lessons that flow into it. */
export function KnowledgeSection({ settings, set }: { settings: Settings; set: (p: Partial<Settings>) => void }) {
  const [status, setStatus] = useState<KnowledgeStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<KnowledgeHit[] | null>(null)
  const [review, setReview] = useState<KnowledgeReviewItem[]>([])
  const [note, setNote] = useState('')
  const loadReview = () => void window.api.knowledgeReview().then(setReview)
  useEffect(() => {
    if (settings.knowledgeDir) loadReview()
    else setReview([])
  }, [settings.knowledgeDir])
  const search = (q: string) => {
    setQuery(q)
    if (!q.trim()) return setHits(null)
    void window.api.knowledgeSearch(q).then((h) => setHits(h))
  }
  const resolve = (name: string, action: 'merge' | 'keep') =>
    void window.api
      .knowledgeResolve(name, action)
      .then(setNote)
      .catch((e: unknown) => setNote(e instanceof Error ? e.message : String(e)))
      .finally(loadReview)
  useEffect(() => void window.api.knowledgeStatus().then(setStatus), [settings.knowledgeDir, settings.knowledgeEmbeddings, settings.knowledgeModel])

  return (
    <section aria-labelledby="s-knowledge">
      <h3 id="s-knowledge">
        <Icon name="bulb" size={15} />
        Knowledge vault (optional)
      </h3>
      <div className="setting">
        <span className="setting-text">
          <span className="setting-label">Obsidian vault</span>
          <span className="setting-hint">
            Off unless you choose a folder; AgentDeck works fully without it. For anyone who wants a plain-text knowledge base that outlives any AI tool. Agents write fixes, gotchas and decisions as plain Markdown notes in an AgentDeck folder here, and search them before they debug. Team lessons
            become notes too. You can read, search and edit it in Obsidian with no agent at all. AgentDeck never touches the rest of the vault.
          </span>
          <span className="setting-hint path">{settings.knowledgeDir || 'Not set'}</span>
          {status?.enabled && !status.problem && (
            <span className="setting-hint">
              {plural(status.notes, 'note')} in {plural(status.projects, 'project')}.
            </span>
          )}
          {status?.problem && <span className="setting-hint error-text">{status.problem}</span>}
        </span>
        <span className="row">
          <button disabled={busy} onClick={() => void window.api.chooseKnowledgeDir().then(() => window.api.knowledgeStatus().then(setStatus))}>
            {settings.knowledgeDir ? 'Change…' : 'Choose…'}
          </button>
          {settings.knowledgeDir && (
            <>
              <button disabled={busy} onClick={() => void window.api.knowledgeOpen()}>
                Open
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  setBusy(true)
                  void window.api
                    .knowledgeSync()
                    .then(setStatus)
                    .finally(() => setBusy(false))
                }}
              >
                Sync now
              </button>
              <button disabled={busy} onClick={() => set({ knowledgeDir: '' })}>
                Turn off
              </button>
            </>
          )}
        </span>
      </div>
      {settings.knowledgeDir && status?.enabled && !status.problem && (
        <div className="setting">
          <span className="setting-text">
            <span className="setting-label">Search the notes</span>
            <input type="search" value={query} placeholder="An error message, a symptom, a topic" aria-label="Search the notes" onChange={(e) => search(e.target.value)} />
            {hits && !hits.length && <span className="setting-hint">Nothing matches.</span>}
            {hits?.map((h) => (
              <button key={h.path} className="link" onClick={() => void window.api.knowledgeOpenNote(h.path)}>
                [{h.type}] {h.title}
                {h.summary && <span className="setting-hint"> {h.summary}</span>}
              </button>
            ))}
          </span>
        </div>
      )}
      {review.length > 0 && (
        <div className="setting">
          <span className="setting-text">
            <span className="setting-label">Needs review ({review.length})</span>
            <span className="setting-hint">Notes that look like copies of another note, or drafts. Merge folds a copy into the older note (the copy is kept in AgentDeck/.agentdeck/merged).</span>
            {review.map((r) => (
              <span key={r.path} className="row">
                <button className="link" onClick={() => void window.api.knowledgeOpenNote(r.path)}>
                  {r.title}
                </button>
                <span className="setting-hint">{r.duplicateOf ? `looks like “${r.duplicateOf}”` : 'draft'}</span>
                {r.duplicateOf && <button onClick={() => resolve(r.name, 'merge')}>Merge</button>}
                <button onClick={() => resolve(r.name, 'keep')}>Keep</button>
              </span>
            ))}
            {note && <span className="setting-hint">{note}</span>}
          </span>
        </div>
      )}
      {settings.knowledgeDir && (
        <label className="setting">
          <span className="setting-text">
            <span className="setting-label">Search by meaning</span>
            <span className="setting-hint">
              Uses a local Ollama model ({settings.knowledgeModel}; run <code>ollama pull {settings.knowledgeModel}</code> once) so a search finds notes that say the same thing in other
              words. Nothing leaves your computer. Without it, search matches words.
              {settings.knowledgeEmbeddings && status && status.embeddings === 'unavailable' && ' Ollama or the model was not found, so search uses words for now.'}
              {settings.knowledgeEmbeddings && status?.embeddings === 'ready' && ` Ready: ${plural(status.embedded ?? 0, 'note')} indexed.`}
            </span>
          </span>
          <input type="checkbox" role="switch" className="switch" checked={settings.knowledgeEmbeddings} onChange={(e) => set({ knowledgeEmbeddings: e.target.checked })} />
        </label>
      )}
    </section>
  )
}
