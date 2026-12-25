import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { writeOwnFile } from '../safe-write'
import { join } from 'node:path'
import { cleanTags, oneLine, splitFrontmatter } from './note'
import type { Context, Vault } from './vault'

const MAX_FILES = 20
const MAX_BYTES = 60_000

/**
 * The fallback for agents without the notes tools (Gemini, or any agent when `node` is missing): a Markdown file dropped
 * in `.agentdeck/inbox/` with `title`, `type` and `tags` in its frontmatter. Each file goes through the same Vault.save as a
 * tool call, is removed when filed, and its outcome is written to `_result.md`. A file that cannot be filed is renamed
 * `.rejected` (never lost, never retried) with the reason in `_result.md`.
 */
export async function ingestInbox(vault: Vault, dir: string, project: string): Promise<number> {
  let names: string[]
  try {
    // An inbox that is a link would file, and delete, somebody else's notes.
    if (!lstatSync(dir).isDirectory()) return 0
    names = readdirSync(dir).filter((f) => f.endsWith('.md') && f !== '_result.md' && !f.startsWith('.')).sort().slice(0, MAX_FILES)
  } catch {
    return 0
  }
  const lines: string[] = []
  for (const f of names) {
    const file = join(dir, f)
    try {
      // Open first, then check the open file (not the path), so it cannot change between the check and the read; a symlink is refused.
      const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
      let text: string
      try {
        const st = fstatSync(fd)
        if (!st.isFile() || st.size > MAX_BYTES) throw new Error('not a note file, or too large')
        text = readFileSync(fd, 'utf8')
      } finally {
        closeSync(fd)
      }
      const { data, body: rest } = splitFrontmatter(text)
      const str = (v: string | string[] | undefined) => oneLine(Array.isArray(v) ? v.join(', ') : v)
      const title = str(data.title) || oneLine(/^#\s+(.+)$/m.exec(rest)?.[1]) || f.replace(/\.md$/, '')
      const ctx: Context = { project, author: str(data.author) || 'an agent', agent: str(data.agent) || 'inbox', session: str(data.session), origin: 'agent' }
      const r = await vault.save({ title, type: str(data.type) || undefined, tags: cleanTags(data.tags), body: rest.replace(/^\s*#\s+.+\n?/, '') }, ctx)
      lines.push(`- ${f}: ${r.message}`)
      if (r.status === 'rejected') renameSync(file, `${file}.rejected`)
      else rmSync(file)
    } catch (e) {
      lines.push(`- ${f}: could not be filed (${(e as Error).message})`)
      try {
        renameSync(file, `${file}.rejected`)
      } catch {
        /* gone already */
      }
    }
  }
  if (lines.length) writeOwnFile(join(dir, '_result.md'), `# Inbox result\n\n${lines.join('\n')}\n`)
  return names.length
}
