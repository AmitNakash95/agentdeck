import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { GithubRepo, GithubStatus } from '../shared/types'
import { which } from './platform'

const run = promisify(execFile)

/** "owner/name" as GitHub allows it: nothing that could read as an option or climb out of the chosen folder. */
export const GITHUB_REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9_.][\w.-]{0,99}$/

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

  /** Clones into a new folder under `parent` and returns it. */
  async clone(repo: string, parent: string): Promise<string> {
    if (!GITHUB_REPO.test(repo)) throw new Error('Name the repository as owner/name.')
    const path = join(parent, repo.split('/')[1])
    if (existsSync(path)) throw new Error(`${path} already exists. Choose it with Browse, or clone somewhere else.`)
    await this.gh(['repo', 'clone', repo, path], 10 * 60_000)
    return path
  }
}
