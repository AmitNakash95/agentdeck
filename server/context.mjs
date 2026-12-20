// Initial context: a standing preprompt and reference files for a team or one project, given to every new agent
// session. The limits repeat src/shared/context.ts (a test keeps them equal). A set is plain text and data: the
// server stores it and never interprets it.
import { normalizeRepo } from './mcp.mjs'

export const LIMITS = { prompt: 20_000, files: 20, fileBytes: 200_000, totalBytes: 600_000 }
export const TEAM_SCOPE = 'team'
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/

/** A refusal with a reason (the server answers 400 with it). */
export class ContextError extends Error {}

/** A set as sent: scope ('team' or a repository key), mode, preprompt and text files. Returns the clean one. */
export function contextInput(b) {
  const scope = b?.scope === TEAM_SCOPE ? TEAM_SCOPE : normalizeRepo(b?.scope)
  if (scope !== TEAM_SCOPE && (!scope.includes('/') || scope.length > 300)) throw new ContextError('scope: team, or a project (host/owner/name)')
  const prompt = typeof b?.prompt === 'string' ? b.prompt.replace(/\r\n/g, '\n').trim() : ''
  if (prompt.length > LIMITS.prompt) throw new ContextError(`prompt: at most ${LIMITS.prompt} characters`)
  const raw = Array.isArray(b?.files) ? b.files : []
  if (raw.length > LIMITS.files) throw new ContextError(`files: at most ${LIMITS.files}`)
  const seen = new Set()
  let total = Buffer.byteLength(prompt)
  const files = raw.map((f) => {
    if (typeof f?.name !== 'string' || !FILE_NAME.test(f.name)) throw new ContextError(`bad file name ${String(f?.name).slice(0, 40)}`)
    if (typeof f.content !== 'string' || f.content.includes('\0')) throw new ContextError(`${f.name}: must be a text file`)
    const size = Buffer.byteLength(f.content)
    if (size > LIMITS.fileBytes) throw new ContextError(`${f.name}: at most ${LIMITS.fileBytes} bytes`)
    if (seen.has(f.name.toLowerCase())) throw new ContextError(`two files are called ${f.name}`)
    seen.add(f.name.toLowerCase())
    total += size
    return { name: f.name, content: f.content }
  })
  if (total > LIMITS.totalBytes) throw new ContextError(`a set is at most ${LIMITS.totalBytes} bytes in all`)
  if (!prompt && !files.length) throw new ContextError('a set needs a preprompt or a file (remove it instead)')
  return { scope, mode: b?.mode === 'replace' && scope !== TEAM_SCOPE ? 'replace' : 'extend', prompt, files }
}

/** A database row as AgentDeck reads it. */
export const contextRow = (r, ownerId) => ({
  id: r.id,
  scope: r.scope,
  mode: r.mode,
  prompt: r.prompt,
  files: r.files,
  author: r.author,
  updatedAt: r.created_at.toISOString(),
  status: r.status,
  decidedBy: r.decided_by ?? undefined,
  mine: r.author_id === ownerId
})
