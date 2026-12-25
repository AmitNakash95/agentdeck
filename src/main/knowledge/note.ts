/**
 * The note format of the knowledge vault: plain Markdown with a small YAML frontmatter, one note per fact. Pure
 * functions only (no Electron, no filesystem), so the MCP server, the app and the tests share them.
 */

/** What agents may write. `tool` and `skill` are reference notes AgentDeck writes about the team's tools and skills. */
export const AGENT_TYPES = ['lesson', 'fix', 'gotcha', 'howto', 'idea', 'decision'] as const
export const NOTE_TYPES = [...AGENT_TYPES, 'tool', 'skill'] as const
export type NoteType = (typeof NOTE_TYPES)[number]
export const STATUSES = ['active', 'superseded', 'draft'] as const
export type NoteStatus = (typeof STATUSES)[number]

export const MAX_TITLE = 140
export const MAX_BODY = 6000
export const MAX_TAGS = 8

/** First line of every generated file (indexes, digests): people edit notes, never these. */
export const MANAGED = '<!-- managed by AgentDeck: generated from the notes, edits here are overwritten -->'

export interface Note {
  id: string
  title: string
  type: NoteType
  /** Repository key (host/owner/name), or '' for a note about no project. */
  project: string
  tags: string[]
  status: NoteStatus
  created: string
  updated: string
  author: string
  agent: string
  source: string
  /** Titles of related notes (wikilink targets). */
  related: string[]
  /** Title of a note this one replaces. */
  supersedes: string
  /** 'team': the note may be shared with the team (never set by AgentDeck itself). */
  share: string
  team: string
  possibleDuplicate: string
  body: string
  /** Vault-relative path, for notes read from disk. */
  path?: string
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g
export const oneLine = (s: unknown): string => String(s ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()
/** A short stable hash (FNV-1a), for ids of notes written by hand. */
export function hash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}
export const cleanText = (s: unknown): string => String(s ?? '').replace(/\r\n?/g, '\n').replace(CONTROL, '').trim()

// ---- Names -----------------------------------------------------------------------------------------------------

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i

/** A title as a file name: what Windows, macOS and Obsidian links all accept. Never empty, never a path. */
export function fileName(title: string): string {
  let s = oneLine(title)
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
  if (s.length > 100) s = s.slice(0, 100).replace(/\s+\S*$/, '') || s.slice(0, 100)
  if (!s) s = 'Untitled'
  return RESERVED.test(s) ? `${s} note` : s
}

/** A project's folder name: github.com/acme/shop → github.com-acme-shop. '' → General is handled by the caller. */
export function projectFolder(project: string): string {
  const s = fileName(project.replace(/\//g, '-').replace(/^-+|-+$/g, ''))
  return s === 'Untitled' ? 'project' : s
}

/** A tag: lowercase letters (any script), digits and dashes; `/` nests like Obsidian tags. */
export function cleanTag(t: unknown): string {
  return oneLine(t)
    .replace(/^#/, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}/_-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-/]+|[-/]+$/g, '')
    .slice(0, 40)
}

export function cleanTags(list: unknown): string[] {
  const raw = Array.isArray(list) ? list : typeof list === 'string' ? list.split(',') : []
  const out: string[] = []
  for (const t of raw) {
    const c = cleanTag(t)
    if (c && !out.includes(c)) out.push(c)
  }
  return out.slice(0, MAX_TAGS)
}

/** `[[Title]]` or `[[Title|alias]]` or a bare title → the title. */
export function linkTarget(s: unknown): string {
  const m = /^\[\[([^\]|#]+)/.exec(oneLine(s))
  return oneLine(m ? m[1] : s).replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim()
}

// ---- Secrets ---------------------------------------------------------------------------------------------------

const SECRET_PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS access key'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, 'a GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}/, 'a GitHub token'],
  [/\bsk-[A-Za-z0-9_-]{20,}/, 'an API key'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'a Google API key'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'a JWT']
]
const ASSIGNED = /\b(?:password|passwd|secret|token|api[_-]?key|private[_-]?key)\b["']?\s*[:=]\s*["']?([A-Za-z0-9+/=_-]{16,})/gi

/** What looks like a secret in the text ("a GitHub token"), or null. A note is for the next engineer, never a vault of keys. */
export function findSecret(text: string): string | null {
  for (const [re, what] of SECRET_PATTERNS) if (re.test(text)) return what
  for (const m of text.matchAll(ASSIGNED)) if (/\d/.test(m[1]) && /[A-Za-z]/.test(m[1])) return 'a password or token'
  return null
}

// ---- Frontmatter -----------------------------------------------------------------------------------------------

const PLAIN = /^[A-Za-z0-9_./@()+ -]+$/
function yamlValue(v: string): string {
  return v === '' ? '""' : PLAIN.test(v) && !/^(true|false|null|yes|no|\d.*)$/i.test(v) && v === v.trim() ? v : JSON.stringify(v)
}
function yamlList(v: string[]): string {
  return `[${v.map((x) => JSON.stringify(x)).join(', ')}]`
}

function unquote(raw: string): string {
  const s = raw.trim()
  if (s.startsWith('"')) {
    try {
      return JSON.parse(s) as string
    } catch {
      return s.replace(/^"|"$/g, '')
    }
  }
  if (s.startsWith("'")) return s.replace(/^'|'$/g, '').replace(/''/g, "'")
  return s.replace(/\s+#.*$/, '')
}

function splitList(inner: string): string[] {
  const out: string[] = []
  let cur = ''
  let q = ''
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]
    if (q) {
      cur += c
      if (c === '\\' && q === '"') cur += inner[++i] ?? ''
      else if (c === q) q = ''
    } else if (c === '"' || c === "'") {
      q = c
      cur += c
    } else if (c === ',') {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  if (cur.trim()) out.push(cur)
  return out.map(unquote).filter((x) => x !== '')
}

/** The frontmatter of a Markdown file as key → string or list, and the text after it. Tolerant of hand-written YAML. */
export function splitFrontmatter(text: string): { data: Record<string, string | string[]>; body: string } {
  const t = text.replace(/\r\n?/g, '\n')
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(t)
  if (!m) return { data: {}, body: t }
  const data: Record<string, string | string[]> = {}
  let list: string[] | null = null
  for (const line of m[1].split('\n')) {
    const item = /^\s+-\s+(.*)$/.exec(line)
    if (item && list) {
      list.push(unquote(item[1]))
      continue
    }
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (!kv) continue
    const val = kv[2].trim()
    if (val === '') {
      list = []
      data[kv[1]] = list
    } else if (val.startsWith('[') && val.endsWith(']')) {
      list = null
      data[kv[1]] = splitList(val.slice(1, -1))
    } else {
      list = null
      data[kv[1]] = unquote(val)
    }
  }
  return { data, body: t.slice(m[0].length) }
}

const str = (v: string | string[] | undefined): string => (Array.isArray(v) ? v.join(', ') : (v ?? ''))
const arr = (v: string | string[] | undefined): string[] => (Array.isArray(v) ? v : v ? [v] : [])

/** The `## Related` list AgentDeck writes at the end of a note, and the marker above what it appends later. */
export const SEEN_MARK = '<!-- agentdeck:seen -->'
const RELATED_HEADING = '## Related'

export function parseNote(text: string, path?: string, fallbackTitle = ''): Note | null {
  const { data, body: rest } = splitFrontmatter(text)
  const title = oneLine(str(data.title)) || oneLine(/^#\s+(.+)$/m.exec(rest)?.[1]) || oneLine(fallbackTitle)
  if (!title) return null
  const type = NOTE_TYPES.find((t) => t === str(data.type)) ?? 'lesson'
  const status = STATUSES.find((s) => s === str(data.status)) ?? 'active'
  const today = new Date().toISOString().slice(0, 10)
  let body = rest.replace(/^\s*#\s+.+\n?/, '').trim()
  const rel = body.indexOf(`\n${RELATED_HEADING}\n`)
  if (rel >= 0) body = body.slice(0, rel).trim()
  else if (body.startsWith(`${RELATED_HEADING}\n`)) body = ''
  return {
    id: oneLine(str(data.id)) || `h-${hash(title)}`,
    title,
    type,
    project: oneLine(str(data.project)),
    tags: cleanTags(arr(data.tags)),
    status,
    created: str(data.created) || today,
    updated: str(data.updated) || str(data.created) || today,
    author: oneLine(str(data.author)),
    agent: oneLine(str(data.agent)),
    source: oneLine(str(data.source)),
    related: arr(data.related).map(linkTarget).filter(Boolean),
    supersedes: linkTarget(str(data.supersedes)),
    share: oneLine(str(data.share)),
    team: oneLine(str(data.team)),
    possibleDuplicate: linkTarget(str(data['possible-duplicate'])),
    body,
    path
  }
}

/** The file for a new note. `seen` lines go under the marker, after a note exists. */
export function renderNote(n: Note): string {
  const fm: string[] = [
    '---',
    `id: ${yamlValue(n.id)}`,
    `title: ${yamlValue(n.title)}`,
    `type: ${n.type}`,
    `project: ${yamlValue(n.project)}`,
    `tags: [${n.tags.map(yamlValue).join(', ')}]`,
    `status: ${n.status}`,
    `created: ${n.created}`,
    `updated: ${n.updated}`,
    `author: ${yamlValue(n.author)}`,
    `agent: ${yamlValue(n.agent)}`
  ]
  if (n.source) fm.push(`source: ${yamlValue(n.source)}`)
  if (n.team) fm.push(`team: ${yamlValue(n.team)}`)
  if (n.related.length) fm.push(`related: ${yamlList(n.related.map((r) => `[[${r}]]`))}`)
  if (n.supersedes) fm.push(`supersedes: ${yamlValue(`[[${n.supersedes}]]`)}`)
  if (n.possibleDuplicate) fm.push(`possible-duplicate: ${yamlValue(`[[${n.possibleDuplicate}]]`)}`)
  if (n.share) fm.push(`share: ${yamlValue(n.share)}`)
  fm.push('---', '', `# ${n.title}`, '', n.body.trim(), '')
  if (n.related.length) fm.push(RELATED_HEADING, ...n.related.map((r) => `- [[${r}]]`), '')
  return fm.join('\n')
}

/** Edits the frontmatter only: a line in the body that looks like a field is the writer's text. */
const inFront = (text: string, edit: (front: string) => string) => text.replace(/^---\r?\n[\s\S]*?\r?\n---/, edit)

/** Adds a "seen again" line to an existing note's text and moves `updated` forward. Everything else is untouched. */
export function addSeen(text: string, line: string, today: string): string {
  let out = inFront(text.replace(/\r\n?/g, '\n'), (front) => front.replace(/^(updated:[ \t]*).*$/m, (_m, p: string) => `${p}${today}`))
  if (!out.includes(SEEN_MARK)) out = `${out.replace(/\n*$/, '\n')}\n${SEEN_MARK}\n`
  return out.replace(SEEN_MARK, `${SEEN_MARK}\n- ${oneLine(line)}`).replace(/\n*$/, '\n')
}

/** Marks a note as replaced (status line only). */
export function markSuperseded(text: string, today: string): string {
  return inFront(text, (front) => front.replace(/^status:[ \t]*.*$/m, 'status: superseded').replace(/^(updated:[ \t]*).*$/m, (_m, p: string) => `${p}${today}`))
}

/** The one line that says when a note applies: its **When:** line, else its first sentence. */
export function summary(n: Pick<Note, 'body'>): string {
  const lines = n.body.split('\n').map((l) => l.trim()).filter(Boolean)
  const when = lines.find((l) => /^\*\*when:?\*\*:?/i.test(l))
  const line = (when ?? lines.find((l) => !/^(#|>|```|[-*]\s*$)/.test(l)) ?? '').replace(/^\*\*[^*]+\*\*:?\s*/, '').replace(/^[-*]\s+/, '')
  const s = oneLine(line.replace(/[*_`]/g, ''))
  return s.length > 160 ? `${s.slice(0, 157).replace(/\s+\S*$/, '')}…` : s
}
