import { useEffect, useState } from 'react'
import type { KnowledgeStatus, Settings } from '../../shared/types'
import { Icon } from './Icon'

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** Settings → Knowledge: the Obsidian vault agents write notes to, and the lessons that flow into it. */
export function KnowledgeSection({ settings, set }: { settings: Settings; set: (p: Partial<Settings>) => void }) {
  const [status, setStatus] = useState<KnowledgeStatus | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => void window.api.knowledgeStatus().then(setStatus), [settings.knowledgeDir, settings.knowledgeEmbeddings, settings.knowledgeModel])

  return (
    <section aria-labelledby="s-knowledge">
      <h3 id="s-knowledge">
        <Icon name="bulb" size={15} />
        Knowledge vault
      </h3>
      <div className="setting">
        <span className="setting-text">
          <span className="setting-label">Obsidian vault</span>
          <span className="setting-hint">
            Agents write fixes, gotchas and decisions as plain Markdown notes in an AgentDeck folder here, and search them before they debug. Team lessons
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
