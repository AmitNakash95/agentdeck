import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { GithubRepo, GithubStatus, Ticket, TicketList, TicketScope } from '../shared/types'
import { which } from './platform'

const run = promisify(execFile)

/** "owner/name" as GitHub allows it: nothing that could read as an option or climb out of the chosen folder. */
export const GITHUB_REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9_.][\w.-]{0,99}$/

export const GITHUB_ISSUE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}#)[A-Za-z0-9_.][\w.-]{0,99}#\d{1,10}$/

interface RawIssue {
  number: number
  title: string
  body?: string | null
  html_url: string
  repository_url: string
  state: string
  labels?: { name: string }[]
  assignee?: { login: string } | null
  created_at: string
  updated_at: string
  pull_request?: unknown
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g
// Repositories mark priority and progress with labels, if at all.
const PRIORITIES = [/\b(urgent|critical|p0)\b/i, /\b(high|p1)\b/i, /\b(medium|p2)\b/i, /\b(low|p3)\b/i]
const UNDER_WAY = /\b(in[ -]progress|doing|wip)\b/i

function ticket(r: RawIssue, me = ''): Ticket {
  const repo = r.repository_url.split('/').slice(-2).join('/')
  const labels = (r.labels ?? []).map((l) => String(l.name).replace(CONTROL, '').slice(0, 60))
  const open = r.state === 'open'
  const started = open && labels.some((l) => UNDER_WAY.test(l))
  return {
    id: `${repo}#${r.number}`,
    identifier: `${repo}#${r.number}`,
    title: String(r.title ?? '').replace(CONTROL, '').slice(0, 300),
    url: /^https:\/\/github\.com\//.test(r.html_url) ? r.html_url : '',
    state: !open ? 'Closed' : started ? 'In progress' : 'Open',
    stateType: !open ? 'completed' : started ? 'started' : 'unstarted',
    team: repo.split('/')[0],
    project: repo,
    labels,
    assignee: r.assignee?.login ?? '',
    mine: !!me && r.assignee?.login === me,
    createdAt: r.created_at ?? '',
    updatedAt: r.updated_at ?? '',
    priority: PRIORITIES.findIndex((p) => labels.some((l) => p.test(l))) + 1,
    description: String(r.body ?? '').replace(CONTROL, '').slice(0, 8000)
  }
}

/**
 * GitHub through the CLI you are already signed in to: AgentDeck holds no GitHub token and talks to GitHub only
 * through `gh`, except to fetch your avatar.
 */
export class Github {
  private known: GithubStatus | undefined

  constructor(
    private readonly find: () => Promise<string | null> = () => which('gh'),
    private readonly get: typeof fetch = fetch
  ) {}

  private async gh(args: string[], timeout = 30_000): Promise<string> {
    const gh = await this.find()
    if (!gh) throw new Error('Install the GitHub CLI (gh), then run "gh auth login".')
    return (await run(gh, args, { timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true })).stdout
  }

  /** Who you are on GitHub. A signed-in answer is kept until `fresh`; anything else is asked again. */
  async status(fresh = false): Promise<GithubStatus> {
    if (!fresh && this.known) return this.known
    this.known = undefined
    if (!(await this.find())) return { state: 'no-cli' }
    let user: { login?: string; name?: string | null; avatar_url?: string }
    try {
      user = JSON.parse(await this.gh(['api', 'user']))
    } catch {
      return { state: 'signed-out' }
    }
    if (!user.login) return { state: 'signed-out' }
    return (this.known = { state: 'ready', login: user.login, name: user.name?.trim() || user.login, avatar: await this.avatar(user.avatar_url) })
  }

  /** As a data address: the window loads nothing from the network. */
  private async avatar(url = ''): Promise<string> {
    if (!url.startsWith('https://avatars.githubusercontent.com/')) return ''
    try {
      const res = await this.get(`${url}${url.includes('?') ? '&' : '?'}s=64`, { signal: AbortSignal.timeout(8000) })
      const type = res.headers.get('content-type') ?? ''
      if (!res.ok || !/^image\/(png|jpeg|gif|webp)$/.test(type)) return ''
      return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`
    } catch {
      return ''
    }
  }

  /** Your own, shared and organization repositories, most recently pushed first (the newest 100). */
  async repos(): Promise<GithubRepo[]> {
    const out = await this.gh(['api', 'user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member'])
    return (JSON.parse(out) as { full_name: string; private: boolean; description: string | null }[])
      .filter((r) => GITHUB_REPO.test(r.full_name))
      .map((r) => ({ name: r.full_name, private: r.private, description: r.description ?? '' }))
  }

  /**
   * Open issues of your own, shared and organization repositories: assigned to you, to nobody, or all of them.
   * Up to three pages, most recently updated first (GitHub counts pull requests in them; those are dropped).
   */
  async issues(scope: TicketScope): Promise<TicketList> {
    const issues: Ticket[] = []
    for (let page = 1; page <= 3; page++) {
      const out = await this.gh(['api', `issues?filter=${scope === 'mine' ? 'assigned' : 'all'}&state=open&sort=updated&per_page=100&page=${page}`])
      const rows = JSON.parse(out) as RawIssue[]
      const me = (await this.status()) as { login?: string }
      for (const r of rows) if (!r.pull_request && (scope !== 'unassigned' || !r.assignee)) issues.push(ticket(r, me.login))
      if (rows.length < 100) return { issues, more: false }
    }
    return { issues, more: true }
  }

  /** A text search over the issues you are involved in, closed ones too. */
  async searchIssues(query: string): Promise<Ticket[]> {
    // -f sends the words as they are (-F would read a file for a leading "@").
    const out = await this.gh(['api', '-X', 'GET', 'search/issues', '-f', `q=${query} is:issue involves:@me`, '-f', 'per_page=25'])
    const me = (await this.status()) as { login?: string }
    return (JSON.parse(out) as { items: RawIssue[] }).items.filter((r) => !r.pull_request).map((r) => ticket(r, me.login))
  }

  /** One issue, by owner/name#12. */
  async issue(identifier: string): Promise<Ticket> {
    const [repo, number] = identifier.split('#')
    if (!GITHUB_ISSUE.test(identifier)) throw new Error('Name the issue as owner/name#12.')
    const me = (await this.status()) as { login?: string }
    return ticket(JSON.parse(await this.gh(['api', `repos/${repo}/issues/${number}`])) as RawIssue, me.login)
  }

  /** Clones into a new folder under `parent` and returns it. */
  async clone(repo: string, parent: string): Promise<string> {
    if (!GITHUB_REPO.test(repo)) throw new Error('Name the repository as owner/name.')
    const path = join(parent, repo.split('/')[1])
    if (existsSync(path)) throw new Error(`${path} already exists. Choose it with Browse, or clone somewhere else.`)
    await this.gh(['repo', 'clone', repo, path], 10 * 60_000)
    return path
  }
}
