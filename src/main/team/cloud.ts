import type { Learning, Presence } from '../../shared/types'
import { http, type TeamBackend } from './backend'

/**
 * Supabase (hosted Postgres) through its REST API. Create the tables with `supabase/schema.sql`.
 * The project key works as the team password: use a project only for this team and keep the key private.
 */
export class CloudBackend implements TeamBackend {
  readonly kind = 'cloud' as const

  constructor(
    private url: string,
    private key: string
  ) {
    this.url = url.replace(/\/+$/, '')
  }

  private call<T>(path: string, method = 'GET', body?: unknown, prefer?: string): Promise<T> {
    return http<T>(`${this.url}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: this.key,
        authorization: `Bearer ${this.key}`,
        'content-type': 'application/json',
        ...(prefer ? { prefer } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
  }

  async check(): Promise<void> {
    await this.call('learnings?select=id&limit=1')
  }

  async listLearnings(repo: string): Promise<Learning[]> {
    // PostgREST caps the rows in one response (Supabase: 1000 by default), silently. Page by id until a page is empty.
    const filter = repo === 'all' ? '' : `repo=eq.${encodeURIComponent(repo)}&`
    const rows: DbLearning[] = []
    for (let after = ''; ; ) {
      const page = await this.call<DbLearning[]>(`learnings?${filter}${after ? `id=gt.${encodeURIComponent(after)}&` : ''}order=id.asc&limit=1000`)
      if (!page.length) break
      rows.push(...page)
      after = page[page.length - 1].id
    }
    return rows.map(fromDbLearning).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  async addLearning(l: Learning, replace = false): Promise<void> {
    // Re-uploading a queued learning is harmless: the id is the primary key.
    await this.call('learnings?on_conflict=id', 'POST', toDbLearning(l), replace ? 'resolution=merge-duplicates' : 'resolution=ignore-duplicates')
  }

  async upsertPresence(rows: Presence[]): Promise<void> {
    if (rows.length) await this.call('presence?on_conflict=id', 'POST', rows.map(toDbPresence), 'resolution=merge-duplicates')
  }

  async removePresence(ids: string[]): Promise<void> {
    if (ids.length) await this.call(`presence?id=in.(${ids.map(encodeURIComponent).join(',')})`, 'DELETE')
  }

  async listPresence(repos: string[] | 'all', since: string): Promise<Presence[]> {
    if (repos !== 'all' && !repos.length) return []
    const filter = repos === 'all' ? '' : `repo=in.(${encodeURIComponent(repos.map((r) => `"${r.replace(/"/g, '')}"`).join(','))})&`
    const rows = await this.call<DbPresence[]>(
      `presence?${filter}updated_at=gte.${encodeURIComponent(since)}&order=updated_at.desc&limit=500`
    )
    return rows.map(fromDbPresence)
  }
}

interface DbLearning {
  id: string
  repo: string
  text: string
  author: string
  session: string
  agent: Learning['agent']
  created_at: string
}
const toDbLearning = (l: Learning): DbLearning => ({
  id: l.id,
  repo: l.repo,
  text: l.text,
  author: l.author,
  session: l.session,
  agent: l.agent,
  created_at: l.createdAt
})
const fromDbLearning = (r: DbLearning): Learning => ({ ...r, createdAt: r.created_at })

interface DbPresence extends Omit<Presence, 'updatedAt' | 'user'> {
  user_name: string
  updated_at: string
}
const toDbPresence = ({ updatedAt, user, ...p }: Presence): DbPresence => ({ ...p, user_name: user, updated_at: updatedAt })
const fromDbPresence = ({ updated_at, user_name, ...p }: DbPresence): Presence => ({ ...p, user: user_name, updatedAt: updated_at })
