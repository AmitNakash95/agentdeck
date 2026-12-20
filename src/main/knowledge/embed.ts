import type { Embedder } from './vault'

/**
 * Embeddings from a local Ollama (`/api/embed`). Off the network by design: the notes never leave the machine. Returns
 * null on any failure (no Ollama, no such model, a timeout), so search falls back to words.
 */
export function ollamaEmbedder(baseUrl: string, model: string, fetchFn: typeof fetch = fetch, timeoutMs = 20_000): Embedder {
  return async (texts) => {
    if (!texts.length) return []
    try {
      const r = await fetchFn(`${baseUrl.replace(/\/+$/, '')}/api/embed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, input: texts }),
        signal: AbortSignal.timeout(timeoutMs)
      })
      if (!r.ok) return null
      const j = (await r.json()) as { embeddings?: unknown }
      const e = j.embeddings
      if (!Array.isArray(e) || e.length !== texts.length || !e.every((v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'number'))) return null
      return e as number[][]
    } catch {
      return null
    }
  }
}
