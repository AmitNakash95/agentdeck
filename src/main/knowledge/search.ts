/** Search over notes: BM25 (words), similarity of two texts (near-duplicates), vectors (optional), and their fusion. */

const STOP = new Set(
  'a an and are as at be but by for from has have i if in into is it its of on or that the their then there these this to was were will with you your we our not no do does did can should would'.split(' ')
)

/** Lowercase words of any script; short and common words dropped. Identifiers like `pg_dump` split into parts too. */
export function tokens(text: string): string[] {
  const out: string[] = []
  for (const w of text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_.-]*/gu) ?? []) {
    const word = w.replace(/[._-]+$/, '')
    if (word.length > 1 && !STOP.has(word)) out.push(word)
    if (/[_.-]/.test(word)) for (const part of word.split(/[_.-]+/)) if (part.length > 1 && !STOP.has(part)) out.push(part)
  }
  return out
}

export interface Doc {
  id: string
  /** Text weight: title and tags count more than the body. */
  title: string
  tags: string[]
  body: string
}

interface Entry {
  id: string
  tf: Map<string, number>
  len: number
}

/** A BM25 index over a set of documents (a few thousand notes index in milliseconds). */
export class Bm25 {
  private entries: Entry[] = []
  private df = new Map<string, number>()
  private avg = 1

  constructor(docs: Doc[]) {
    for (const d of docs) {
      const toks = [...tokens(d.title), ...tokens(d.title), ...tokens(d.title), ...d.tags.flatMap(tokens), ...d.tags.flatMap(tokens), ...tokens(d.body)]
      const tf = new Map<string, number>()
      for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1)
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1)
      this.entries.push({ id: d.id, tf, len: toks.length })
    }
    this.avg = this.entries.reduce((n, e) => n + e.len, 0) / (this.entries.length || 1) || 1
  }

  /** Documents that match any query word, best first, with their scores. */
  search(query: string, limit = 10): { id: string; score: number }[] {
    const q = [...new Set(tokens(query))]
    const n = this.entries.length
    const hits: { id: string; score: number }[] = []
    for (const e of this.entries) {
      let score = 0
      for (const t of q) {
        const f = e.tf.get(t)
        if (!f) continue
        const df = this.df.get(t) ?? 0
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5))
        score += (idf * (f * 2.2)) / (f + 1.2 * (0.25 + (0.75 * e.len) / this.avg))
      }
      if (score > 0) hits.push({ id: e.id, score })
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit)
  }
}

/** How much two texts overlap, 0 to 1: Jaccard over runs of three words, so a reworded copy still scores high. */
export function similarity(a: string, b: string): number {
  const grams = (s: string) => {
    const t = tokens(s)
    const out = new Set<string>()
    if (t.length < 3) for (const w of t) out.add(w)
    for (let i = 0; i + 2 < t.length; i++) out.add(`${t[i]} ${t[i + 1]} ${t[i + 2]}`)
    return out
  }
  const x = grams(a)
  const y = grams(b)
  if (!x.size || !y.size) return 0
  let both = 0
  for (const g of x) if (y.has(g)) both++
  return both / (x.size + y.size - both)
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0
  let na = 0
  let nb = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

/** Reciprocal-rank fusion of ranked id lists: no scores to calibrate between words and meaning. */
export function fuse(lists: string[][], k = 60): { id: string; score: number }[] {
  const score = new Map<string, number>()
  for (const l of lists) l.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + 1 / (k + i + 1)))
  return [...score].map(([id, s]) => ({ id, score: s })).sort((a, b) => b.score - a.score)
}

/** Vectors as base64 float32 (a quarter of the size of a JSON array of numbers). */
export const packVector = (v: ArrayLike<number>): string => Buffer.from(new Float32Array(Array.from(v)).buffer).toString('base64')
export function unpackVector(s: string): Float32Array {
  const b = Buffer.from(s, 'base64')
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
}
