import { existsSync, rmSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

export async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-C', cwd, ...args], { maxBuffer: 64 * 1024 * 1024 })
  return stdout
}

export async function repoRoot(path: string): Promise<string> {
  return (await git(path, ['rev-parse', '--show-toplevel'])).trim()
}

export async function currentBranch(repo: string): Promise<string> {
  return (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
}

export async function listBranches(repo: string): Promise<string[]> {
  const out = await git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])
  return out.split('\n').filter(Boolean)
}

export async function addWorktree(repo: string, path: string, branch: string, base: string): Promise<void> {
  await git(repo, ['worktree', 'add', '-b', branch, path, base])
}

export async function removeWorktree(repo: string, path: string, branch: string, deleteBranch: boolean): Promise<void> {
  // Windows can hold files open for a moment after a process exits: retry, then clean up whatever is left.
  for (let attempt = 0; attempt < 5; attempt++) {
    const ok = await git(repo, ['worktree', 'remove', '--force', path]).then(() => true, () => false)
    if (ok || !existsSync(path)) break
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1)))
  }
  if (existsSync(path)) rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  await git(repo, ['worktree', 'prune']).catch(() => undefined)
  if (deleteBranch) await git(repo, ['branch', '-D', branch]).catch(() => undefined)
}

/** Everything the session changed since it branched: commits, working tree, and untracked files. */
export async function diffSinceBase(worktree: string, base: string): Promise<{ stat: string; patch: string }> {
  const mergeBase = (await git(worktree, ['merge-base', base, 'HEAD'])).trim()
  const stat = await git(worktree, ['diff', '--stat', mergeBase])
  let patch = await git(worktree, ['diff', mergeBase])
  const untracked = (await git(worktree, ['ls-files', '--others', '--exclude-standard'])).split('\n').filter(Boolean)
  for (const file of untracked) {
    // `git diff --no-index` exits 1 when files differ, which is always the case here.
    const out = await git(worktree, ['diff', '--no-index', '--', '/dev/null', file]).catch(
      (e: { stdout?: string }) => e.stdout ?? ''
    )
    patch += out
  }
  const untrackedStat = untracked.length ? `\n${untracked.length} untracked file(s): ${untracked.join(', ')}\n` : ''
  return { stat: stat + untrackedStat, patch }
}

export async function commitAll(worktree: string, message: string): Promise<string> {
  await git(worktree, ['add', '-A'])
  await git(worktree, ['commit', '-m', message])
  return (await git(worktree, ['log', '-1', '--format=%h %s'])).trim()
}

export async function excludeInRepo(repo: string, pattern: string): Promise<void> {
  const { appendFile, readFile } = await import('node:fs/promises')
  const commonDir = (await git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim()
  const file = `${commonDir}/info/exclude`
  const current = await readFile(file, 'utf8').catch(() => '')
  if (!current.split('\n').includes(pattern)) await appendFile(file, `${current.endsWith('\n') || !current ? '' : '\n'}${pattern}\n`)
}

/**
 * A repo's identity across machines: the origin URL as host/owner/name, so
 * `git@github.com:Acme/App.git` and `https://github.com/acme/app` are the same repo.
 * Repos without a remote fall back to `local/<folder>`.
 */
export function normalizeRemote(url: string): string {
  let u = url.trim().replace(/\.git\/?$/, '')
  const scp = /^[\w.-]+@([^:/]+):(.+)$/.exec(u) // git@host:owner/name
  if (scp) u = `${scp[1]}/${scp[2]}`
  else u = u.replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '').replace(/:\d+(?=\/)/, '')
  return u.replace(/\/+$/, '').toLowerCase()
}

/** Key for a repo with no remote: its folder name. Works for Windows paths too. */
export function localKey(repo: string): string {
  return `local/${(repo.split(/[\\/]/).filter(Boolean).pop() ?? repo).toLowerCase()}`
}

export async function repoKey(repo: string): Promise<string> {
  const url = (await git(repo, ['remote', 'get-url', 'origin']).catch(() => '')).trim()
  return url ? normalizeRemote(url) : localKey(repo)
}
