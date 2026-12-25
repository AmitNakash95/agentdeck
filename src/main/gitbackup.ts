import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { git, normalizeRemote } from './git'
import { writePrivate } from './backup'

/**
 * Backups versioned with git: when the backup folder is a git repository, one stable file is committed (only when its
 * content changed) and pushed to origin, so every version of every lesson, tool and skill stays in the history.
 * A repository GitHub reports as public is never pushed to: backups hold your team's lessons.
 */

export const GIT_FILE = 'agentdeck-backup.md'
const UNCHANGED = 'Nothing changed since the last version.'

/** The backup without its export time, which changes every run. */
const body = (text: string) => text.replace(/^exported: .*$/m, '')

export async function isGitRepo(dir: string): Promise<boolean> {
  return git(dir, ['rev-parse', '--is-inside-work-tree']).then(
    (o) => o.trim() === 'true',
    () => false
  )
}

/** true / false from GitHub's public API (a private repository answers 404 there); null when unknown. */
export async function githubPublic(remote: string, fetchFn: typeof fetch = fetch): Promise<boolean | null> {
  const m = /^github\.com\/([\w.-]+)\/([\w.-]+)$/.exec(normalizeRemote(remote))
  if (!m) return null
  try {
    const r = await fetchFn(`https://api.github.com/repos/${m[1]}/${m[2]}`, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) })
    if (r.status === 404) return false
    if (!r.ok) return null
    return (await r.json()).private === false
  } catch {
    return null
  }
}

export interface GitBackupResult {
  file: string
  committed: boolean
  pushed: boolean
  /** Why it was not pushed, when it was not. */
  note?: string
}

export async function gitBackup(dir: string, text: string, message: string, fetchFn: typeof fetch = fetch): Promise<GitBackupResult> {
  const file = join(dir, GIT_FILE)
  let before = ''
  try {
    before = readFileSync(file, 'utf8')
  } catch {
    /* first backup */
  }
  if (!before || body(before) !== body(text)) writePrivate(file, text)
  // Asked of git, not of the file: a commit that failed last time (signing, a lock) is still waiting.
  const changed = !!(await git(dir, ['status', '--porcelain', '--', GIT_FILE])).trim()
  if (changed) {
    await git(dir, ['add', '--', GIT_FILE])
    // Use your git identity; a repository without one gets AgentDeck's.
    const named = (await git(dir, ['config', 'user.email']).catch(() => '')).trim()
    const who = named ? [] : ['-c', 'user.name=AgentDeck', '-c', 'user.email=agentdeck@localhost']
    await git(dir, [...who, 'commit', '--no-verify', '-m', message, '--', GIT_FILE])
  }
  const remote = (await git(dir, ['remote', 'get-url', 'origin']).catch(() => '')).trim()
  if (!remote) return { file, committed: changed, pushed: false, note: changed ? 'Committed. The repository has no origin to push to.' : UNCHANGED }
  // Everything origin does not have yet, which is what a push would publish.
  const waiting = await git(dir, ['log', '--name-only', '--format=%x01', 'HEAD', '--not', '--remotes=origin'])
  if (!waiting.trim()) return { file, committed: changed, pushed: false, note: UNCHANGED }
  const held = (why: string): GitBackupResult => ({ file, committed: changed, pushed: false, note: `Committed, not pushed: ${why}` })
  const top = (await git(dir, ['rev-parse', '--show-prefix'])).trim()
  if (waiting.split('\n').some((f) => f && f !== '\x01' && f !== `${top}${GIT_FILE}`)) {
    return held('this repository has other commits that are not on origin, and pushing would publish them too. Push them yourself, or use a folder of its own.')
  }
  const open = await githubPublic(remote, fetchFn)
  if (open === true) return held('the GitHub repository is public, and backups hold your lessons. Make it private.')
  if (open === null && normalizeRemote(remote).startsWith('github.com/')) return held('GitHub could not say whether the repository is private. It will be tried again.')
  try {
    await git(dir, ['push', '--quiet', 'origin', 'HEAD'])
    return { file, committed: changed, pushed: true }
  } catch (e) {
    return held((e as Error).message.split('\n').find((l) => /error|fatal|denied|rejected/i.test(l)) ?? 'push failed')
  }
}
