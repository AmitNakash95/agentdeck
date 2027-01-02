import type { DiffResult } from '../shared/types'
import { accessSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdtempSync, openSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

export async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-C', cwd, ...args], { maxBuffer: 64 * 1024 * 1024 })
  return stdout
}

/** Uncommitted files, new ones too: `status.showUntrackedFiles=no` in the repository would leave those out. */
export const STATUS = ['status', '--porcelain', '--untracked-files=normal']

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

/** The branches a new session can start from. A commit without any branch is not an empty repository: say so. */
export async function startBranches(repo: string): Promise<string[]> {
  const branches = await listBranches(repo)
  if (!branches.length && (await git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => true, () => false)))
    throw new Error('This repository is on a detached HEAD and has no branch. Run git switch -c main in it, then start a session.')
  return branches
}

export async function addWorktree(repo: string, path: string, branch: string, base: string): Promise<void> {
  checkBase(base)
  await git(repo, ['worktree', 'add', '-b', branch, path, base])
}

/** The branch to start from comes from the window or a shared plan: never something git reads as an option. */
export function checkBase(base: string): void {
  if (!base || /^-|[\s\0]/.test(base)) throw new Error(`"${base}" is not a branch name.`)
}

/** A branch name git accepts and that cannot be read as an option. */
export const BRANCH_NAME = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)[\w./-]{1,200}(?<![./])$/

/**
 * A worktree on a branch that already exists: the local one, or origin's (tracked). git refuses a branch that is
 * checked out in another folder; that message is made plain. Answers whether it made the local branch.
 */
export async function addExistingWorktree(repo: string, path: string, branch: string): Promise<boolean> {
  const local = await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false)
  try {
    if (local) {
      await git(repo, ['worktree', 'add', path, branch])
      return false
    }
    await git(repo, ['fetch', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]).catch(() => {
      throw new Error(`No branch ${branch} here or on origin.`)
    })
    await git(repo, ['worktree', 'add', '--track', '-b', branch, path, `origin/${branch}`])
    return true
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
  if (existsSync(path)) {
    rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
    // This one only, not `prune`: another worktree may be on a disk that is not connected now.
    await git(repo, ['worktree', 'remove', '--force', path]).catch(() => undefined)
  }
  if (deleteBranch) await git(repo, ['branch', '-D', branch]).catch(() => undefined)
}


/** Like git(), with text on its standard input. */
export function gitInput(cwd: string, args: string[], input: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd, env, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (error, stdout) => (error ? reject(error) : resolve(stdout)))
    // git may exit before it reads: its own error says why, and the broken pipe must not end the app.
    child.stdin!.on('error', () => {})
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

/** How much of a diff is read: more than anybody reads, and little enough for the window to stay quick. */
export const PATCH_LIMITS = { file: 1_000_000, all: 10_000_000 }
const HEAD = 'diff --git '

/** A patch as git writes it, in pieces. A file past the limits keeps its heading, with a line saying why its text is not there. */
export class CappedPatch {
  private readonly files: { text: string; dropped: boolean }[] = []
  private size = 0
  private rest = ''
  private lineStart = true

  constructor(private readonly limits = PATCH_LIMITS) {}

  add(piece: string): void {
    const text = this.rest + piece
    this.rest = ''
    for (let at = 0; at < text.length; ) {
      if (this.lineStart) {
        // Content lines start with a space, + or -, so this is always the next file. It may be cut off at the end.
        if (text.length - at < HEAD.length && HEAD.startsWith(text.slice(at))) return void (this.rest = text.slice(at))
        if (text.startsWith(HEAD, at)) this.files.push({ text: '', dropped: false })
      }
      const nl = text.indexOf('\n', at)
      const end = nl < 0 ? text.length : nl + 1
      this.keep(text.slice(at, end))
      this.lineStart = nl >= 0
      at = end
    }
  }

  private keep(line: string): void {
    const file = this.files.at(-1)
    if (!file || file.dropped) return
    file.text += line
    this.size += line.length
    const big = file.text.length > this.limits.file
    // Its first line is always kept whole: it names the file.
    if ((!big && this.size <= this.limits.all) || !file.text.includes('\n')) return
    this.size -= file.text.length
    file.text = `${file.text.slice(0, file.text.indexOf('\n'))}\n${big ? 'Too large to show here' : 'Not shown: there are too many changes to show them all'}. Open the folder to read it.\n`
    file.dropped = true
  }

  text(): string {
    return this.files.map((f) => f.text).join('')
  }
}

/**
 * The patch the window reads has one shape, whatever your git settings say: no colour, external or text conversion
 * tool, or other prefixes.
 */
const PLAIN_CONFIG = ['core.quotepath', 'diff.noprefix', 'diff.mnemonicprefix', 'diff.suppressBlankEmpty'].flatMap((k) => ['-c', `${k}=false`])
const PLAIN_PATCH = ['--no-color', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', '--submodule=short']

/** Runs `git diff` into `out` as it is written, so that a very large one is never held whole. */
function streamPatch(worktree: string, args: string[], out: CappedPatch, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn('git', ['-C', worktree, ...PLAIN_CONFIG, 'diff', ...PLAIN_PATCH, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let err = ''
    p.stdout.setEncoding('utf8').on('data', (d: string) => out.add(d))
    p.stderr.setEncoding('utf8').on('data', (d: string) => (err = (err + d).slice(-2000)))
    p.on('error', reject)
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || `git diff stopped (${code})`))))
  })
}

/** Whether git can read a new file. A repository inside this one ends in a slash: it is listed, not read. */
function canRead(worktree: string, file: string): boolean {
  if (file.endsWith('/')) return false
  try {
    if (!lstatSync(join(worktree, file)).isSymbolicLink()) accessSync(join(worktree, file), constants.R_OK)
    return true
  } catch {
    return false
  }
}

/** The new files' text, in one go: an index of their own names them as "to be added", so yours is not touched. */
async function untrackedPatch(worktree: string, files: string[], out: CappedPatch): Promise<void> {
  const readable = files.filter((f) => canRead(worktree, f))
  if (!readable.length) return
  const dir = mkdtempSync(join(tmpdir(), 'agentdeck-diff-'))
  const env = { ...process.env, GIT_INDEX_FILE: join(dir, 'index') }
  try {
    await gitInput(worktree, ['--literal-pathspecs', 'add', '--intent-to-add', '--pathspec-from-file=-', '--pathspec-file-nul'], readable.join('\0'), env)
    await streamPatch(worktree, [], out, env)
  } catch (e) {
    // They are still in the list of files.
    console.error('new files:', (e as Error).message)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Everything the session changed since it branched: commits, working tree, and untracked files. */
export async function diffSinceBase(worktree: string, base: string): Promise<DiffResult> {
  const mergeBase = (await git(worktree, ['merge-base', base, 'HEAD'])).trim()
  const stat = await git(worktree, ['diff', '--no-color', '--stat', mergeBase])
  const shown = new CappedPatch()
  await streamPatch(worktree, [mergeBase], shown)
  const untracked = (await git(worktree, ['ls-files', '-z', '--others', '--exclude-standard'])).split('\0').filter(Boolean)
  await untrackedPatch(worktree, untracked, shown)
  const patch = shown.text()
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
  // `git add` would mark them resolved, conflict markers and all.
  const conflicts = (await git(worktree, ['diff', '--name-only', '-z', '--diff-filter=U'])).split('\0').filter(Boolean)
  if (conflicts.length) throw new Error(`Merge conflicts in ${[...new Set(conflicts)].join(', ')}. Resolve them and run git add, then commit.`)
  if (files) {
    if (!files.length) throw new Error('Choose at least one file to commit.')
    // Without a path, git would add every file: deleted ones need no adding, the commit below takes them.
    const there = files.filter((f) => existsSync(join(worktree, f)))
    if (there.length) await git(worktree, ['--literal-pathspecs', 'add', '-A', '--', ...there])
    await git(worktree, ['--literal-pathspecs', 'commit', '-m', message, '--', ...files])
  } else {
    await git(worktree, ['add', '-A'])
    await git(worktree, ['commit', '-m', message])
  }
  return (await git(worktree, ['log', '-1', '--format=%h %s'])).trim()
}

/** Whether the repository itself keeps this file, so that writing to it would show up as a change to commit. When git cannot say: yes. */
export const tracksFile = (worktree: string, path: string): Promise<boolean> =>
  git(worktree, ['ls-files', '-z', '--', path]).then((out) => !!out, (e: Error) => !/not a git repository/i.test(e.message))

export async function excludeInRepo(repo: string, pattern: string): Promise<void> {
  const { appendFile, mkdir, readFile } = await import('node:fs/promises')
  const commonDir = (await git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim()
  const file = `${commonDir}/info/exclude`
  const current = await readFile(file, 'utf8').catch(() => '')
  // Some templates make repositories without it.
  await mkdir(`${commonDir}/info`, { recursive: true })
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
  else u = u.replace(/^[a-z+]+:\/\//i, '').replace(/^[^/]*@/, '').replace(/:\d+(?=\/)/, '')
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
    git(worktree, STATUS),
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

/**
 * Throws away one file's uncommitted changes. They are saved first as a patch in the temp folder, so `restoreChange`
 * can put them back. Only a path git itself lists as changed is accepted.
 */
export async function discardChange(worktree: string, path: string): Promise<string> {
  const untracked = (await git(worktree, ['ls-files', '-z', '--others', '--exclude-standard'])).split('\0').includes(path)
  const entry = untracked ? undefined : nameStatus(await git(worktree, ['diff', '--name-status', '-z', 'HEAD'])).find((f) => f.path === path)
  if (!untracked && !entry) throw new Error('That file has no uncommitted change.')
  const paths = entry && 'from' in entry ? [(entry as { from: string }).from, path] : [path]
  const patch = join(mkdtempSync(join(tmpdir(), 'agentdeck-discard-')), 'change.patch')
  // Written by git itself, so bytes that are not UTF-8 survive; whatever your diff settings, the patch must apply.
  const diff = ['--literal-pathspecs', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicprefix=false', 'diff', '--binary', '--no-renames', '--no-ext-diff', '--no-textconv', `--output=${patch}`]
  if (untracked) {
    // Exits 1 because the files differ.
    await git(worktree, [...diff, '--no-index', '--', '/dev/null', path]).catch(() => undefined)
    // An unreadable file gives an empty patch, or none.
    if (!existsSync(patch) || !statSync(patch).size) throw new Error('Could not save the file first, so nothing was discarded.')
    rmSync(join(worktree, path))
  } else {
    await git(worktree, [...diff, 'HEAD', '--', ...paths])
    await git(worktree, ['--literal-pathspecs', 'restore', '--source=HEAD', '--staged', '--worktree', '--', ...paths])
  }
  return patch
}

export async function restoreChange(worktree: string, patch: string): Promise<void> {
  await git(worktree, ['apply', '--binary', '--whitespace=nowarn', patch])
}
