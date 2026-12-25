import type { DiffResult } from '../shared/types'
import { closeSync, existsSync, fstatSync, openSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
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

/** A branch name git accepts and that cannot be read as an option. */
export const BRANCH_NAME = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)[\w./-]{1,200}(?<![./])$/

/**
 * A worktree on a branch that already exists: the local one, or origin's (tracked). git refuses a branch that is
 * checked out in another folder; that message is made plain.
 */
export async function addExistingWorktree(repo: string, path: string, branch: string): Promise<void> {
  const local = await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false)
  try {
    if (local) {
      await git(repo, ['worktree', 'add', path, branch])
      return
    }
    await git(repo, ['fetch', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]).catch(() => {
      throw new Error(`No branch ${branch} here or on origin.`)
    })
    await git(repo, ['worktree', 'add', '--track', '-b', branch, path, `origin/${branch}`])
  } catch (e) {
    const m = /is already (?:checked out|used by worktree) at '([^']+)'/.exec((e as Error).message)
    if (m) throw new Error(`${branch} is checked out in ${m[1]}. Switch that folder to another branch first.`)
    throw e
  }
}

/** The ref to compare against for a base branch: the local one when it exists, else origin's. */
export async function baseRef(repo: string, name: string): Promise<string> {
  if (await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).then(() => true, () => false)) return name
  await git(repo, ['fetch', 'origin', `+refs/heads/${name}:refs/remotes/origin/${name}`]).catch(() => undefined)
  return (await git(repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${name}`]).then(() => true, () => false)) ? `origin/${name}` : name
}

export async function removeWorktree(repo: string, path: string, branch: string, deleteBranch: boolean): Promise<void> {
  // Windows can hold files open for a moment after a process exits: retry, then clean up whatever is left.
  for (let attempt = 0; attempt < 5; attempt++) {
    const failure = await git(repo, ['worktree', 'remove', '--force', path]).then(() => '', (e: Error) => e.message)
    // Someone locked it on purpose: that is not the Windows case below.
    if (/locked working tree/i.test(failure)) throw new Error(`${path} is locked (git worktree lock). Unlock it to archive this session.`)
    if (!failure || !existsSync(path)) break
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1)))
  }
  if (existsSync(path)) rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  await git(repo, ['worktree', 'prune']).catch(() => undefined)
  if (deleteBranch) await git(repo, ['branch', '-D', branch]).catch(() => undefined)
}

/** What removing a worktree would lose: files not committed, and commits its base does not have. */
export async function unsaved(path: string, base: string): Promise<{ files: number; commits: number }> {
  const files = await git(path, ['status', '--porcelain']).then((o) => o.split('\n').filter(Boolean).length, () => 0)
  const commits = await git(path, ['rev-list', '--count', `${await baseRef(path, base)}..HEAD`]).then((o) => Number(o.trim()) || 0, () => 0)
  return { files, commits }
}

/** Like git(), with text on its standard input. */
export function gitInput(cwd: string, args: string[], input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (error, stdout) => (error ? reject(error) : resolve(stdout)))
    child.stdin!.end(input)
  })
}

/** Paths and their status letters from `--name-status -z` output (a rename lists the old path, then the new). */
function nameStatus(out: string): { status: string; path: string; from?: string }[] {
  const parts = out.split('\0').filter(Boolean)
  const files: { status: string; path: string; from?: string }[] = []
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++][0]
    if (status === 'R' || status === 'C') files.push({ status, from: parts[i++], path: parts[i++] })
    else files.push({ status, path: parts[i++] })
  }
  return files
}

/** Everything the session changed since it branched: commits, working tree, and untracked files. */
export async function diffSinceBase(worktree: string, base: string): Promise<DiffResult> {
  const mergeBase = (await git(worktree, ['merge-base', base, 'HEAD'])).trim()
  const stat = await git(worktree, ['diff', '--stat', mergeBase])
  let patch = await git(worktree, ['-c', 'core.quotepath=false', 'diff', mergeBase])
  const untracked = (await git(worktree, ['ls-files', '-z', '--others', '--exclude-standard'])).split('\0').filter(Boolean)
  for (const file of untracked) {
    // `git diff --no-index` exits 1 when files differ, which is always the case here.
    const out = await git(worktree, ['-c', 'core.quotepath=false', 'diff', '--no-index', '--', '/dev/null', file]).catch(
      (e: { stdout?: string }) => e.stdout ?? ''
    )
    patch += out
  }
  const untrackedStat = untracked.length ? `\n${untracked.length} untracked file(s): ${untracked.join(', ')}\n` : ''
  // What is not committed yet can be committed, file by file; the rest of the list is already in commits.
  const pending = nameStatus(await git(worktree, ['diff', '--name-status', '-z', 'HEAD']))
  const all = new Map(nameStatus(await git(worktree, ['diff', '--name-status', '-z', mergeBase])).map((f) => [f.path, f]))
  for (const f of pending) if (!all.has(f.path)) all.set(f.path, f)
  for (const path of untracked) all.set(path, { status: 'A', path })
  const uncommitted = new Map([...pending.map((f) => [f.path, f] as const), ...untracked.map((path) => [path, { status: 'A', path }] as const)])
  const files = [...all.values()]
    .map((f) => ({ path: f.path, status: f.status, uncommitted: uncommitted.has(f.path), ...(uncommitted.get(f.path) && 'from' in uncommitted.get(f.path)! && { from: (uncommitted.get(f.path) as { from?: string }).from }) }))
    .sort((a, b) => a.path.localeCompare(b.path))
  return { stat: stat + untrackedStat, patch, files }
}

/** Commits everything, or only the named files (their other changes stay as they are). */
export async function commitAll(worktree: string, message: string, files?: string[]): Promise<string> {
  if (files) {
    if (!files.length) throw new Error('Choose at least one file to commit.')
    await git(worktree, ['--literal-pathspecs', 'add', '-A', '--', ...files.filter((f) => existsSync(join(worktree, f)))])
    await git(worktree, ['--literal-pathspecs', 'commit', '-m', message, '--', ...files])
  } else {
    await git(worktree, ['add', '-A'])
    await git(worktree, ['commit', '-m', message])
  }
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

/** Size of what a worktree changed since it branched from base: commits, files and lines (untracked files count). */
export async function changeStats(worktree: string, base: string) {
  const mergeBase = (await git(worktree, ['merge-base', base, 'HEAD'])).trim()
  const [count, short, status, untracked] = await Promise.all([
    git(worktree, ['rev-list', '--count', `${mergeBase}..HEAD`]),
    git(worktree, ['diff', '--numstat', mergeBase]),
    git(worktree, ['status', '--porcelain']),
    git(worktree, ['ls-files', '--others', '--exclude-standard'])
  ])
  let added = 0
  let removed = 0
  const files = new Set<string>()
  for (const line of short.split('\n').filter(Boolean)) {
    const [a, r, file] = line.split('\t')
    added += Number(a) || 0 // '-' for binary files
    removed += Number(r) || 0
    files.add(file)
  }
  const extra = untracked.split('\n').filter(Boolean)
  for (const f of extra) {
    files.add(f)
    // New files count as added lines (small text files only; binaries and big files count as a file).
    let fd: number | undefined
    try {
      fd = openSync(join(worktree, f), 'r')
      if (fstatSync(fd).size > 1_000_000) continue
      const text = readFileSync(fd, 'utf8')
      if (!text.includes('\0')) added += text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
    } catch {
      /* removed meanwhile */
    } finally {
      if (fd !== undefined) closeSync(fd)
    }
  }
  return { commits: Number(count.trim()) || 0, files: files.size, added, removed, uncommitted: status.trim().length > 0, untracked: extra }
}
