import type { Learning, Presence } from '../../shared/types'
import { http, type TeamBackend } from './backend'

/**
 * Talks to the AgentDeck team server (`server/`), wherever it runs: an office machine with Docker Compose,
 * Google Cloud Run (`deploy/gcp`) or AWS ECS (`deploy/aws`). Same API everywhere.
 */
export class SelfHostedBackend implements TeamBackend {
  constructor(
    private url: string,
    private token: string,
    readonly kind: 'selfhosted' | 'gcp' | 'aws' = 'selfhosted'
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

  listLearnings(repo: string): Promise<Learning[]> {
    return this.call(`/v1/learnings?repo=${encodeURIComponent(repo)}`)
  }

  async addLearning(learning: Learning): Promise<void> {
    await this.call('/v1/learnings', 'POST', learning)
  }

  async upsertPresence(rows: Presence[]): Promise<void> {
    if (rows.length) await this.call('/v1/presence', 'PUT', rows)
  }

  async removePresence(ids: string[]): Promise<void> {
    if (ids.length) await this.call('/v1/presence', 'DELETE', ids)
  }

  listPresence(repos: string[], since: string): Promise<Presence[]> {
    const q = new URLSearchParams({ since })
    for (const r of repos) q.append('repo', r)
    return this.call(`/v1/presence?${q}`)
  }
}
