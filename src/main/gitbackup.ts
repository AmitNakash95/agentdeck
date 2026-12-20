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
  if (before && body(before) === body(text)) return { file, committed: false, pushed: false, note: 'Nothing changed since the last version.' }
  writePrivate(file, text)
  await git(dir, ['add', '--', GIT_FILE])
  // Use your git identity; a repository without one gets AgentDeck's.
  const named = (await git(dir, ['config', 'user.email']).catch(() => '')).trim()
  const who = named ? [] : ['-c', 'user.name=AgentDeck', '-c', 'user.email=agentdeck@localhost']
  await git(dir, [...who, 'commit', '--no-verify', '-m', message, '--', GIT_FILE])
  const remote = (await git(dir, ['remote', 'get-url', 'origin']).catch(() => '')).trim()
  if (!remote) return { file, committed: true, pushed: false, note: 'Committed. The repository has no origin to push to.' }
  if ((await githubPublic(remote, fetchFn)) === true) {
    return { file, committed: true, pushed: false, note: 'Committed, not pushed: the GitHub repository is public, and backups hold your lessons. Make it private.' }
  }
  try {
    await git(dir, ['push', '--quiet', 'origin', 'HEAD'])
    return { file, committed: true, pushed: true }
  } catch (e) {
    return { file, committed: true, pushed: false, note: `Committed, not pushed: ${(e as Error).message.split('\n').find((l) => /error|fatal|denied|rejected/i.test(l)) ?? 'push failed'}` }
  }
}
