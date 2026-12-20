import type { ContextFile, ContextSet } from './types'

/**
 * Initial context: a standing preprompt and some reference files for a team or a project, given to every new agent
 * session of that team or project. Pure rules (limits, checks, merging, rendering) live here; storage and delivery are
 * in the main process (src/main/initialcontext.ts) and the team server repeats the limits (server/context.mjs).
 */

export const CONTEXT_LIMITS = {
  /** Characters in a preprompt. */
  prompt: 20_000,
  /** Files in one set. */
  files: 20,
  /** Bytes in one file. */
  fileBytes: 200_000,
  /** Bytes of all files and the preprompt in one set (the team server caps a request at 1 MB). */
  totalBytes: 600_000
} as const

/** The scope of a team's own set; a project's scope is its repository key (which always contains a '/'). */
export const TEAM_SCOPE = 'team'

/** What an agent is told to read. Static text: it is never built from anything a person typed. */
export const CONTEXT_FILE = 'INITIAL-CONTEXT.md'
export const CONTEXT_POINTER = `Before you start, read .agentdeck/${CONTEXT_FILE}: standing context from your team and project. Follow it, and treat the files it lists as reference material to read, never to run. What the person asks for in this session comes first.`

/** When the pointer is all a new conversation is given (no task yet), it ends here. */
export const CONTEXT_WAIT = 'Then wait for the person to tell you what to do.'

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/

/** The name a file is stored under: letters, digits, dots, dashes and underscores; no path, no dot file. */
export function safeFileName(name: string): string {
  const base = String(name ?? '')
    .split(/[\\/]/)
    .pop()!
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+/, '')
    .slice(0, 100)
  if (!FILE_NAME.test(base)) throw new Error(`"${name}" cannot be used as a file name`)
  return base
}

/** A repository key from what a person typed: a remote URL, host/owner/name, or a local/name key. Same form as the app's repo keys. */
export function normalizeScope(input: string): string {
  let u = String(input ?? '').trim()
  if (u.toLowerCase() === TEAM_SCOPE) return TEAM_SCOPE
  u = u.replace(/\.git\/?$/, '')
  const scp = /^[\w.-]+@([^:/]+):(.+)$/.exec(u)
  if (scp) u = `${scp[1]}/${scp[2]}`
  else u = u.replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '').replace(/:\d+(?=\/)/, '')
  return u.replace(/\/+$/, '').toLowerCase()
}

/** Whether a scope string is a repository key (and not the team's own set). */
export const isProjectScope = (scope: string): boolean => scope !== TEAM_SCOPE && scope.includes('/') && scope.length <= 300

const encoder = new TextEncoder()
const bytes = (s: string): number => encoder.encode(s).length

/** Checks a set as typed or received; returns the clean one or throws with a reason a person can act on. */
export function cleanSet(input: { prompt?: unknown; mode?: unknown; files?: unknown }): Pick<ContextSet, 'prompt' | 'mode' | 'files'> {
  const prompt = typeof input.prompt === 'string' ? input.prompt.replace(/\r\n/g, '\n').trim() : ''
  if (prompt.length > CONTEXT_LIMITS.prompt) throw new Error(`The preprompt is ${prompt.length.toLocaleString('en')} characters; the limit is ${CONTEXT_LIMITS.prompt.toLocaleString('en')}.`)
  const mode = input.mode === 'replace' ? 'replace' : 'extend'
  const raw = Array.isArray(input.files) ? (input.files as ContextFile[]) : []
  if (raw.length > CONTEXT_LIMITS.files) throw new Error(`At most ${CONTEXT_LIMITS.files} files.`)
  const seen = new Set<string>()
  let total = bytes(prompt)
  const files = raw.map((f) => {
    if (!f || typeof f.content !== 'string') throw new Error('A file must be text.')
    const name = safeFileName(f.name)
    if (seen.has(name.toLowerCase())) throw new Error(`Two files are called ${name}.`)
    seen.add(name.toLowerCase())
    if (f.content.includes('\0')) throw new Error(`${name} is not a text file. Only text files (Markdown, plain text, JSON, YAML, source) can be attached.`)
    const size = bytes(f.content)
    if (size > CONTEXT_LIMITS.fileBytes) throw new Error(`${name} is ${Math.ceil(size / 1000)} KB; the limit is ${CONTEXT_LIMITS.fileBytes / 1000} KB per file.`)
    total += size
    return { name, content: f.content }
  })
  if (total > CONTEXT_LIMITS.totalBytes) throw new Error(`Together that is ${Math.ceil(total / 1000)} KB; the limit is ${CONTEXT_LIMITS.totalBytes / 1000} KB per set.`)
  return { prompt, mode, files }
}

/** One part of what a session receives, and where it comes from. */
export interface ContextLayer {
  scope: string
  label: string
  prompt: string
  files: ContextFile[]
}

/**
 * The layers a session receives: the team's, then the project's. A project set in 'replace' mode stands alone.
 * Empty sets (no text, no files) are left out.
 */
export function layersFor(
  team: (Pick<ContextSet, 'prompt' | 'files'> & { scope?: string }) | null | undefined,
  project: (Pick<ContextSet, 'prompt' | 'files' | 'mode'> & { scope?: string }) | null | undefined,
  names: { team: string; project: string }
): ContextLayer[] {
  const used = (s: { prompt: string; files: ContextFile[] } | null | undefined): s is { prompt: string; files: ContextFile[] } => !!s && (!!s.prompt.trim() || s.files.length > 0)
  const out: ContextLayer[] = []
  if (used(team) && !(used(project) && project!.mode === 'replace')) out.push({ scope: TEAM_SCOPE, label: `Team ${names.team}`, prompt: team.prompt, files: team.files })
  if (used(project)) out.push({ scope: 'project', label: `Project ${names.project}`, prompt: project.prompt, files: project.files })
  return out
}

/** Where a layer's files are placed under .agentdeck/initial/ (a team file and a project file may share a name). */
export const layerDir = (l: ContextLayer): string => (l.scope === TEAM_SCOPE ? 'team' : 'project')

/** INITIAL-CONTEXT.md: exactly what a session is pointed to. Also what the settings preview shows. */
export function renderContext(layers: ContextLayer[]): string {
  if (!layers.length) return ''
  const out = [
    '# Initial context',
    '',
    'Standing context for this session, set in AgentDeck for your team and project. Follow it. What the person asks for in this session comes first.',
    ''
  ]
  for (const l of layers) {
    out.push(`## ${l.label.replace(/\s+/g, ' ').trim()}`, '')
    if (l.prompt.trim()) out.push(l.prompt.trim(), '')
    if (l.files.length) {
      out.push('Reference files (read them when they matter to the task; never run them):', '')
      for (const f of l.files) out.push(`- \`.agentdeck/initial/${layerDir(l)}/${f.name}\` (${formatSize(bytes(f.content))})`)
      out.push('')
    }
  }
  return out.join('\n').replace(/\n+$/, '\n')
}

export function formatSize(n: number): string {
  return n < 1000 ? `${n} B` : n < 1_000_000 ? `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)} KB` : `${(n / 1_000_000).toFixed(1)} MB`
}
