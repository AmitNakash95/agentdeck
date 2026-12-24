import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Session } from '../shared/types'
import { git, normalizeRemote } from './git'
import { which } from './platform'

const run = promisify(execFile)

/**
 * Open a pull request from a session: push its branch, then create the PR with the GitHub CLI when it is installed and
 * signed in. Without it, the browser gets GitHub's compare page with the branch picked, to finish there.
 */

export interface PrResult {
  url: string
  /** 'created' by gh, 'exists' already, or 'compare' when you finish it in the browser. */
  how: 'created' | 'exists' | 'compare'
}

/** https://github.com/owner/repo for a GitHub origin (SSH or HTTPS), else null. */
export function githubRepoUrl(remote: string): string | null {
  const n = normalizeRemote(remote)
  return /^github\.com\/[\w.-]+\/[\w.-]+$/.test(n) ? `https://${n}` : null
}

export function compareUrl(repoUrl: string, base: string, branch: string): string {
  const ref = (b: string) => b.split('/').map(encodeURIComponent).join('/')
  return `${repoUrl}/compare/${ref(base)}...${ref(branch)}?expand=1`
}

export function prBody(s: Session, commits: string[]): string {
  const lines: string[] = []
  if (s.ticket) lines.push(s.ticket.url.startsWith('https://github.com/') ? `Closes ${s.ticket.identifier}: ${s.ticket.title}` : `Linear: [${s.ticket.identifier}](${s.ticket.url}) ${s.ticket.title}`, '')
  if (commits.length) lines.push('Commits:', ...commits.slice(0, 30).map((c) => `- ${c}`))
  return lines.join('\n') || s.title
}

export async function openPr(s: Session, ghPath?: string | null): Promise<PrResult> {
  if ((await git(s.worktree, ['status', '--porcelain'])).trim()) {
    throw new Error('Commit the changes first (Changes → Commit all): a pull request has only committed work.')
  }
  const commits = (await git(s.worktree, ['log', '--format=%s', `${s.baseBranch}..HEAD`])).split('\n').filter(Boolean)
  if (!commits.length) throw new Error(`No commits on ${s.branch} beyond ${s.baseBranch} yet.`)
  const remote = (await git(s.worktree, ['remote', 'get-url', 'origin']).catch(() => '')).trim()
  if (!remote) throw new Error('This repository has no origin remote to push to.')
  await git(s.worktree, ['push', '-u', 'origin', `HEAD:refs/heads/${s.branch}`])

  const gh = ghPath === undefined ? await which('gh') : ghPath
  if (gh) {
    const opts = { cwd: s.worktree, timeout: 60_000, windowsHide: true }
    const existing = await run(gh, ['pr', 'view', s.branch, '--json', 'url', '--jq', '.url'], opts).then(
      (r) => r.stdout.trim(),
      () => ''
    )
    if (existing) return { url: existing, how: 'exists' }
    try {
      const title = commits.length === 1 ? commits[0] : s.title
      const r = await run(gh, ['pr', 'create', '--base', s.baseBranch, '--head', s.branch, '--title', title, '--body', prBody(s, commits.reverse())], opts)
      const url = r.stdout.trim().split('\n').pop() ?? ''
      if (/^https:\/\//.test(url)) return { url, how: 'created' }
    } catch {
      /* not signed in, or not a GitHub repo: fall back to the browser */
    }
  }
  const repo = githubRepoUrl(remote)
  if (!repo) throw new Error(`Pushed ${s.branch}. Open the pull request on your git host; AgentDeck opens them for GitHub repositories.`)
  return { url: compareUrl(repo, s.baseBranch, s.branch), how: 'compare' }
}
