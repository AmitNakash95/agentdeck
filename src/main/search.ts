import { readFileSync } from 'node:fs'
import { usesClaude, type Session, type SearchHit } from '../shared/types'
import { claudeFiles, codexFiles } from './tools/reader'
import { claudeRecap, codexRecap } from './metrics'

/**
 * Search across sessions: what you asked, what agents answered (their transcripts on this computer) and, for any
 * session, what its terminal shows. Read-only and local.
 */

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)|\x1b[@-Z\\-_]/g

const cache = new Map<string, { size: number; said: { who: 'you' | 'agent'; text: string }[] }>()

/** Everything said in a transcript, you and the agent, oldest first. */
function said(file: string, agent: 'claude' | 'codex') {
  let content: string
  try {
    content = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const hit = cache.get(file)
  if (hit && hit.size === content.length) return hit.said
  const out: { who: 'you' | 'agent'; text: string }[] = []
  // The recap parsers keep only the last report; run them per line to keep every message.
  for (const line of content.split('\n')) {
    const r = agent === 'claude' ? claudeRecap(line) : codexRecap(line)
    for (const a of r.asks) out.push({ who: 'you', text: a })
    if (r.lastReport) out.push({ who: 'agent', text: r.lastReport })
  }
  cache.set(file, { size: content.length, said: out })
  return out
}

export function snippet(text: string, at: number, len: number, width = 140): string {
  const start = Math.max(0, at - Math.floor((width - len) / 2))
  const end = Math.min(text.length, start + width)
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`
}

export function searchSessions(sessions: Session[], query: string, backlog: (id: string) => string): SearchHit[] {
  const q = query.trim().toLowerCase()
  if (q.length < 2) return []
  const hits: SearchHit[] = []
  for (const s of sessions) {
    const found: SearchHit['matches'] = []
    const look = (who: SearchHit['matches'][number]['who'], text: string) => {
      if (found.length >= 3) return
      const i = text.toLowerCase().indexOf(q)
      if (i >= 0) found.push({ who, text: snippet(text, i, q.length) })
    }
    if (usesClaude(s.agent) || s.agent === 'codex') {
      const files = usesClaude(s.agent) ? claudeFiles(s.worktree) : (codexFiles([s.worktree], s.createdAt - 60_000).get(s.worktree) ?? [])
      // Newest messages first: they are usually what you are looking for.
      for (const f of files) for (const m of [...said(f, usesClaude(s.agent) ? 'claude' : 'codex')].reverse()) look(m.who, m.text)
    }
    if (found.length < 3) look('terminal', backlog(s.id).replace(ANSI, ''))
    if (found.length) hits.push({ id: s.id, matches: found })
  }
  return hits.slice(0, 40)
}
