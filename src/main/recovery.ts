import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { currentBranch, git } from './git'
import { readSaved, writeWhole } from './safe-write'

/**
 * Getting work back. Before Archive removes anything, what it would remove is kept as a ref in your own repository
 * (never pushed); and a worktree that no session knows about can be made into a session again.
 */

export interface Archived {
  id: string
  repo: string
  title: string
  branch: string
  ref: string
  at: number
  /** Uncommitted files that were in the worktree. */
  files: number
}

export interface LostSession {
  worktree: string
  repo: string
  branch: string
  title: string
  id: string
}

const KEEP = 100
const list = (home: string) => join(home, 'archived.json')

export const archived = (home: string): Archived[] => readSaved<Archived[]>(list(home), [])

/** A commit of everything in the worktree (ignored files left out), made without touching its branch or index. */
async function snapshot(worktree: string): Promise<string> {
  const index = join(tmpdir(), `agentdeck-index-${randomBytes(6).toString('hex')}`)
  const who = { GIT_AUTHOR_NAME: 'AgentDeck', GIT_AUTHOR_EMAIL: 'agentdeck@localhost', GIT_COMMITTER_NAME: 'AgentDeck', GIT_COMMITTER_EMAIL: 'agentdeck@localhost' }
  const run = async (...args: string[]) =>
    (await promisify(execFile)('git', args, { cwd: worktree, env: { ...process.env, ...who, GIT_INDEX_FILE: index }, maxBuffer: 32 * 1024 * 1024, windowsHide: true })).stdout.trim()
  try {
    await run('read-tree', 'HEAD')
    await run('add', '-A')
    return await run('commit-tree', await run('write-tree'), '-p', 'HEAD', '-m', 'Uncommitted work when AgentDeck archived this session')
  } finally {
    rmSync(index, { force: true })
  }
}

/**
 * Keeps what archiving would remove: uncommitted files, and the branch's commits when the branch goes too. Nothing to
 * lose keeps nothing. A failure is thrown, so the worktree is not removed without its copy.
 */
export async function keepWork(home: string, s: { id: string; repo: string; worktree: string; branch: string; title: string }, commitsAtRisk: number): Promise<Archived | null> {
  if (!existsSync(s.worktree)) return null
  // A project that was deleted or moved has nowhere to keep a copy, and its session must still be removable.
  if (!(await git(s.worktree, ['rev-parse', '--git-dir']).then(() => true, () => false))) return null
  const files = (await git(s.worktree, ['status', '--porcelain'])).split('\n').filter(Boolean).length
  if (!files && !commitsAtRisk) return null
  const commit = files ? await snapshot(s.worktree) : (await git(s.worktree, ['rev-parse', 'HEAD'])).trim()
  const entry: Archived = { id: s.id, repo: s.repo, title: s.title, branch: s.branch, ref: `refs/agentdeck/archived/${s.id}`, at: Date.now(), files }
  await git(s.repo, ['update-ref', entry.ref, commit])
  const all = [entry, ...archived(home).filter((a) => a.id !== s.id)]
  for (const old of all.slice(KEEP)) await git(old.repo, ['update-ref', '-d', old.ref]).catch(() => undefined)
  writeWhole(list(home), JSON.stringify(all.slice(0, KEEP), null, 2), 0o600)
  return entry
}

/** Brings archived work back as a new branch `recovered/…`, to open a session on or merge. Existing branches are untouched. */
export async function restoreArchived(home: string, id: string): Promise<string> {
  const entry = archived(home).find((a) => a.id === id)
  if (!entry) throw new Error('That archived work is not listed any more.')
  const branch = `recovered/${entry.branch.replace(/^(agent|recovered)\//, '')}`
  const exists = await git(entry.repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then((o) => o.trim(), () => '')
  const commit = (await git(entry.repo, ['rev-parse', '--verify', entry.ref])).trim()
  if (exists && exists !== commit) throw new Error(`Branch ${branch} already exists. Rename or delete it, then restore again.`)
  if (!exists) await git(entry.repo, ['branch', branch, entry.ref])
  return branch
}

/** Worktrees under AgentDeck's folder that no session points at, as after a lost or damaged session list. */
export async function lostSessions(worktrees: string, known: string[]): Promise<LostSession[]> {
  const have = new Set(known.map((p) => resolve(p)))
  const dirs = (at: string) => {
    try {
      return readdirSync(at).map((n) => join(at, n)).filter((p) => statSync(p).isDirectory())
    } catch {
      return []
    }
  }
  const found: LostSession[] = []
  for (const worktree of dirs(worktrees).flatMap(dirs)) {
    if (have.has(resolve(worktree)) || !existsSync(join(worktree, '.git'))) continue
    try {
      const repo = dirname(resolve(worktree, (await git(worktree, ['rev-parse', '--git-common-dir'])).trim()))
      const name = worktree.split(/[\\/]/).pop()!
      const id = /-([0-9a-f]{8})$/.exec(name)?.[1] ?? randomBytes(4).toString('hex')
      found.push({ worktree, repo, branch: await currentBranch(worktree), id, title: name.replace(/-[0-9a-f]{8}$/, '').replace(/-/g, ' ') })
    } catch {
      // Its repository is gone: nothing a session could work on.
    }
  }
  return found
}
