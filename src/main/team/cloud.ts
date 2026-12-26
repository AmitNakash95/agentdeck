import type { Decision, Learning, Presence, LessonDetails } from '../../shared/types'
import { http, type Claim, type TeamBackend } from './backend'

/** A claim nobody has renewed for this long is anyone's (the schema's rule). */
const CLAIM_MS = 24 * 3_600_000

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
    await this.call('learnings?on_conflict=id', 'POST', toDbLearning(l), 'resolution=ignore-duplicates')
    // A restore that replaces changes what the project key may change: the text and the review status, never who wrote it.
    if (replace) await this.call(`learnings?id=eq.${encodeURIComponent(l.id)}`, 'PATCH', { text: l.text, status: l.status ?? null })
  }

  async decideLearning(id: string, action: 'approve' | 'reject', text?: string, details?: LessonDetails): Promise<void> {
    // The row comes back so a refused change (no update policy yet: see the upgrade SQL in supabase/schema.sql) is not silent.
    const patch =
      action === 'approve'
        ? { status: null, ...(text !== undefined ? { text } : {}), ...(details ? { meta: Object.keys(details).length ? details : null } : {}) }
        : { status: 'rejected' }
    const done = await this.call<unknown[]>(`learnings?id=eq.${encodeURIComponent(id)}`, 'PATCH', patch, 'return=representation')
    if (!done?.length) throw new Error('Supabase did not change the lesson: run the upgrade SQL from supabase/schema.sql (the "suggested lessons" block) once')
  }

  async listDecisions(repo: string, since?: string): Promise<Decision[]> {
    const filter = (repo === 'all' ? '' : `repo=eq.${encodeURIComponent(repo)}&`) + (since ? `created_at=gte.${encodeURIComponent(since)}&` : '')
    const rows: DbDecision[] = []
    for (let after = ''; ; ) {
      const page = await this.call<DbDecision[]>(`decisions?${filter}${after ? `id=gt.${encodeURIComponent(after)}&` : ''}order=id.asc&limit=1000`)
      if (!page.length) break
      rows.push(...page)
      after = page[page.length - 1].id
    }
    return rows.map(fromDbDecision).sort((a, b) => a.at.localeCompare(b.at))
  }

  async addDecision(d: Decision): Promise<void> {
    // Insert only: the policies in supabase/schema.sql give no way to change or delete an entry.
    await this.call('decisions?on_conflict=id', 'POST', toDbDecision(d), 'resolution=ignore-duplicates')
  }

  async upsertPresence(rows: Presence[]): Promise<void> {
    if (!rows.length) return
    const send = (body: unknown) => this.call('presence?on_conflict=id', 'POST', body, 'resolution=merge-duplicates')
    // Every row has the same keys, as PostgREST requires.
    const full = rows.map((r) => ({ ...toDbPresence(r), tickets: r.tickets ?? [] }))
    await send(full).catch((e: Error) => {
      // A project whose schema.sql predates tickets: share everything else.
      if (!/tickets/.test(e.message)) throw e
      return send(rows.map(({ tickets: _, ...r }) => toDbPresence(r)))
    })
  }

  async listClaims(): Promise<Claim[]> {
    const since = new Date(Date.now() - CLAIM_MS).toISOString()
    const rows = await this.call<{ ticket: string; user_name: string }[]>(`ticket_claims?renewed_at=gt.${encodeURIComponent(since)}&limit=1000`)
    return rows.map((r) => ({ ticket: r.ticket, user: r.user_name }))
  }

  async releaseClaims({ ticket, session }: { ticket?: string; session?: string }): Promise<void> {
    const [column, value] = ticket ? ['ticket', ticket] : ['session', session]
    if (value) await this.call(`ticket_claims?${column}=eq.${encodeURIComponent(value)}`, 'DELETE')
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
  /** null or absent: approved. */
  status?: Learning['status'] | null
  meta?: Pick<Learning, 'title' | 'source' | 'commit' | 'checkedOn' | 'repos' | 'topics'> | null
}
const metaOf = ({ title, source, commit, checkedOn, repos, topics }: Learning): DbLearning['meta'] => {
  const meta = Object.fromEntries(Object.entries({ title, source, commit, checkedOn, repos, topics }).filter(([, v]) => v !== undefined))
  return Object.keys(meta).length ? meta : null
}
const toDbLearning = (l: Learning): DbLearning => ({
  id: l.id,
  repo: l.repo,
  text: l.text,
  author: l.author,
  session: l.session,
  agent: l.agent,
  created_at: l.createdAt,
  // Only when there is one: a Supabase project without the upgrade (no status column) keeps accepting approved lessons.
  ...(l.status ? { status: l.status } : {}),
  // Likewise: only a lesson with details needs the meta column.
  ...(metaOf(l) ? { meta: metaOf(l) } : {})
})
const fromDbLearning = ({ status, meta, ...r }: DbLearning): Learning => ({ ...meta, ...r, createdAt: r.created_at, ...(status ? { status } : {}) })

interface DbDecision {
  id: string
  repo: string
  kind: Decision['kind']
  subject: string
  text: string
  before_text: string | null
  actor: string
  actor_type: Decision['by']
  agent: string | null
  session: string | null
  created_at: string
}
const toDbDecision = (d: Decision): DbDecision => ({
  id: d.id,
  repo: d.repo,
  kind: d.kind,
  subject: d.subject,
  text: d.text,
  before_text: d.before ?? null,
  actor: d.actor,
  actor_type: d.by,
  agent: d.agent ?? null,
  session: d.session ?? null,
  created_at: d.at
})
const fromDbDecision = (r: DbDecision): Decision => ({
  id: r.id,
  repo: r.repo,
  kind: r.kind,
  subject: r.subject,
  text: r.text,
  ...(r.before_text ? { before: r.before_text } : {}),
  actor: r.actor,
  by: r.actor_type,
  ...(r.agent ? { agent: r.agent } : {}),
  ...(r.session ? { session: r.session } : {}),
  at: r.created_at
})

interface DbPresence extends Omit<Presence, 'updatedAt' | 'user'> {
  user_name: string
  updated_at: string
}
const toDbPresence = ({ updatedAt, user, ...p }: Presence): DbPresence => ({ ...p, user_name: user, updated_at: updatedAt })
const fromDbPresence = ({ updated_at, user_name, ...p }: DbPresence): Presence => ({ ...p, user: user_name, updatedAt: updated_at })
