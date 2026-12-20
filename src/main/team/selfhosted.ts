import type { Learning, Member, Presence, TeamInfo } from '../../shared/types'
import { http, type TeamBackend } from './backend'

/**
 * Talks to the AgentDeck team server (`server/`), wherever it runs: an office machine with Docker Compose,
 * Google Cloud Run (`deploy/gcp`), AWS ECS (`deploy/aws`) or Railway (`deploy/railway`). Same API everywhere.
 */
export class SelfHostedBackend implements TeamBackend {
  constructor(
    private url: string,
    private token: string,
    readonly kind: 'selfhosted' | 'gcp' | 'aws' | 'railway' = 'selfhosted'
  ) {
    this.url = url.replace(/\/+$/, '')
  }

  private call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    return http<T>(this.url + path, {
      method,
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
  }

  async check(): Promise<void> {
    await this.call('/v1/whoami')
  }

  whoami(): Promise<TeamInfo> {
    return this.call('/v1/whoami')
  }

  createMember(name: string): Promise<{ id: string; name: string; token: string }> {
    return this.call('/v1/members', 'POST', { name })
  }

  listMembers(): Promise<Member[]> {
    return this.call('/v1/members')
  }

  async revokeMember(id: string): Promise<void> {
    await this.call('/v1/members/revoke', 'POST', { id })
  }

  listLearnings(repo: string): Promise<Learning[]> {
    return this.call(repo === 'all' ? '/v1/learnings?all=1' : `/v1/learnings?repo=${encodeURIComponent(repo)}`)
  }

  async addLearning(learning: Learning, replace = false): Promise<void> {
    await this.call('/v1/learnings', 'POST', replace ? { ...learning, replace: true } : learning)
  }

  async upsertPresence(rows: Presence[]): Promise<void> {
    if (rows.length) await this.call('/v1/presence', 'PUT', rows)
  }

  async removePresence(ids: string[]): Promise<void> {
    if (ids.length) await this.call('/v1/presence', 'DELETE', ids)
  }

  listPresence(repos: string[] | 'all', since: string): Promise<Presence[]> {
    const q = new URLSearchParams({ since })
    if (repos === 'all') q.set('all', '1')
    else for (const r of repos) q.append('repo', r)
    return this.call(`/v1/presence?${q}`)
  }
}
