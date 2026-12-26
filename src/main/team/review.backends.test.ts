import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Decision, Learning } from '../../shared/types'
import { CloudBackend } from './cloud'
import { LocalBackend } from './local'
import { SelfHostedBackend } from './selfhosted'

const dir = () => mkdtempSync(join(tmpdir(), 'adk-review-'))
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const lesson = (n: number, patch: Partial<Learning> = {}): Learning => ({ id: id(n), repo: 'github.com/acme/app', text: `lesson ${n}`, author: 'dana', session: 's', agent: 'claude', createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(), ...patch })
const decision = (n: number, patch: Partial<Decision> = {}): Decision => ({ id: id(n), repo: 'github.com/acme/app', kind: 'suggested', subject: id(1), text: 'lesson 1', actor: 'dana', by: 'agent', agent: 'claude', at: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(), ...patch })

function fakeFetch(answer: (url: URL, init: RequestInit) => unknown) {
  const seen: { url: URL; init: RequestInit }[] = []
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    seen.push({ url, init })
    const a = answer(url, init)
    return new Response(a === undefined ? '' : JSON.stringify(a), { status: 200 })
  })
  return seen
}
afterEach(() => vi.unstubAllGlobals())

describe('LocalBackend: suggested lessons and the history', () => {
  it('keeps a lesson’s status, and approving clears it (with the text as edited)', async () => {
    const b = new LocalBackend(dir())
    await b.addLearning(lesson(1, { status: 'suggested' }))
    await b.addLearning(lesson(2))
    expect((await b.listLearnings('github.com/acme/app')).map((l) => l.status)).toEqual(['suggested', undefined])
    await b.decideLearning(id(1), 'approve', 'lesson 1, better')
    const [first] = await b.listLearnings('github.com/acme/app')
    expect(first).toMatchObject({ text: 'lesson 1, better' })
    expect('status' in first).toBe(false)
  })

  it('rejecting keeps the text with status rejected; approving without text keeps the text', async () => {
    const b = new LocalBackend(dir())
    await b.addLearning(lesson(1, { status: 'suggested' }))
    await b.addLearning(lesson(2, { status: 'suggested', repo: 'github.com/acme/other' }))
    await b.decideLearning(id(1), 'reject')
    await b.decideLearning(id(2), 'approve')
    expect((await b.listLearnings('github.com/acme/app'))[0]).toMatchObject({ status: 'rejected', text: 'lesson 1' })
    expect((await b.listLearnings('github.com/acme/other'))[0]).toMatchObject({ text: 'lesson 2' })
  })

  it('says so when the lesson is not there', async () => {
    await expect(new LocalBackend(dir()).decideLearning(id(9), 'reject')).rejects.toThrow(/not saved here/)
  })

  it('appends history entries, per project, and never adds one twice', async () => {
    const b = new LocalBackend(dir())
    await b.addDecision(decision(1))
    await b.addDecision(decision(1, { text: 'changed' }))
    await b.addDecision(decision(2, { kind: 'approved', actor: 'amit', by: 'person' }))
    await b.addDecision(decision(3, { repo: 'github.com/acme/other' }))
    expect((await b.listDecisions('github.com/acme/app')).map((d) => d.kind)).toEqual(['suggested', 'approved'])
    expect((await b.listDecisions('github.com/acme/app'))[0].text).toBe('lesson 1')
    expect(await b.listDecisions('all')).toHaveLength(3)
    expect(await b.listDecisions('github.com/nobody/here')).toEqual([])
  })

  it('lists the history from a time on, oldest first', async () => {
    const b = new LocalBackend(dir())
    await b.addDecision(decision(5))
    await b.addDecision(decision(2))
    expect((await b.listDecisions('all')).map((d) => d.id)).toEqual([id(2), id(5)])
    expect((await b.listDecisions('all', decision(3).at)).map((d) => d.id)).toEqual([id(5)])
  })

  it('keeps history files inside their folder and reads a damaged one as empty', async () => {
    const home = dir()
    const b = new LocalBackend(home)
    await b.addDecision(decision(1, { repo: '../../../etc/passwd' }))
    const files = readdirSync(join(home, 'team', 'decisions'))
    expect(files.every((f) => /^[a-zA-Z0-9-]+\.jsonl$/.test(f))).toBe(true)
    writeFileSync(join(home, 'team', 'decisions', files[0]), 'not json\n')
    expect(await b.listDecisions('all')).toEqual([])
  })
})

describe('SelfHostedBackend: suggested lessons and the history', () => {
  const server = 'https://team.example.com'

  it('asks for suggested and rejected lessons too, so only this version sees them', async () => {
    const seen = fakeFetch(() => [])
    const b = new SelfHostedBackend(server, 't')
    await b.listLearnings('r/x')
    await b.listLearnings('all')
    expect(seen[0].url.searchParams.get('review')).toBe('1')
    expect(seen[1].url.searchParams.get('review')).toBe('1')
    expect(b.auditsLessons).toBe(true)
  })

  it('never sends a suggestion to a server that would put it straight into every session', async () => {
    const seen = fakeFetch((url) => (url.pathname === '/v1/whoami' ? { ok: true, role: 'member', name: 'd', team: 'T' } : { ok: true }))
    const b = new SelfHostedBackend(server, 't')
    await expect(b.addLearning(lesson(1, { status: 'suggested' }))).rejects.toThrow(/too old to hold suggested lessons/)
    expect(seen.some((s) => s.url.pathname === '/v1/learnings')).toBe(false)
    // an approved lesson needs no such check
    await b.addLearning(lesson(2))
    expect(seen.at(-1)!.url.pathname).toBe('/v1/learnings')
  })

  it('sends a suggestion to a server that holds it back, and passes on what the server declined', async () => {
    let skipped: string | undefined
    const seen = fakeFetch((url) => (url.pathname === '/v1/whoami' ? { ok: true, role: 'member', name: 'd', team: 'T', review: true } : { ok: true, ...(skipped ? { skipped } : {}) }))
    const b = new SelfHostedBackend(server, 't')
    expect(await b.addLearning(lesson(1, { status: 'suggested' }))).toBeUndefined()
    expect(JSON.parse(seen.at(-1)!.init.body as string).status).toBe('suggested')
    skipped = 'limit'
    expect(await b.addLearning(lesson(2, { status: 'suggested' }))).toEqual({ skipped: 'limit' })
    expect(seen.filter((s) => s.url.pathname === '/v1/whoami')).toHaveLength(1) // asked once
  })

  it('asks again later when the server could not be reached to ask', async () => {
    let up = false
    const seen = fakeFetch((url) => {
      if (!up) throw new Error('down')
      return url.pathname === '/v1/whoami' ? { review: true } : { ok: true }
    })
    const b = new SelfHostedBackend(server, 't')
    await expect(b.addLearning(lesson(1, { status: 'suggested' }))).rejects.toThrow()
    up = true
    await b.addLearning(lesson(1, { status: 'suggested' }))
    expect(seen.at(-1)!.url.pathname).toBe('/v1/learnings')
  })

  it('sets who approves through the settings route', async () => {
    const seen = fakeFetch(() => ({ ok: true }))
    await new SelfHostedBackend(server, 't').setReviewBy('members')
    expect(seen[0].url.pathname).toBe('/v1/settings/review')
    expect(JSON.parse(seen[0].init.body as string)).toEqual({ reviewBy: 'members' })
  })

  it('asks for a second person through the same route', async () => {
    const seen = fakeFetch(() => ({ ok: true }))
    await new SelfHostedBackend(server, 't').setSecondPerson(true)
    expect(JSON.parse(seen[0].init.body as string)).toEqual({ secondPerson: true })
  })

  it('keeps a lesson’s details on Supabase, and reads them back', async () => {
    const lesson = { id: id(9), repo: 'r', text: 't', author: 'a', session: 's', agent: 'claude' as const, createdAt: '2026-01-01T00:00:00.000Z', title: 'Name', topics: ['export'] }
    let pages = 0
    const seen = fakeFetch(() => pages++ > 1 ? [] : [{ id: id(9), repo: 'r', text: 't', author: 'a', session: 's', agent: 'claude', created_at: lesson.createdAt, meta: { title: 'Name' } }])
    const b = new CloudBackend('https://p.supabase.co', 'k')
    await b.addLearning(lesson)
    expect(JSON.parse(seen[0].init.body as string).meta).toEqual({ title: 'Name', topics: ['export'] })
    expect((await b.listLearnings('r'))[0]).toMatchObject({ title: 'Name' })
  })

  it('sends edited details, and refuses where the server would drop them', async () => {
    const seen = fakeFetch((url) => (url.pathname === '/v1/whoami' ? { ok: true, features: ['lessons'] } : { ok: true }))
    await new SelfHostedBackend(server, 't').decideLearning(id(1), 'approve', undefined, { title: 'Name' })
    expect(JSON.parse(seen.at(-1)!.init.body as string)).toEqual({ id: id(1), action: 'approve', meta: { title: 'Name' } })
    fakeFetch(() => ({ ok: true, features: [] }))
    await expect(new SelfHostedBackend(server, 't').decideLearning(id(1), 'approve', undefined, { title: 'Name' })).rejects.toThrow(/too old/)
  })

  it('replaces details on Supabase, and empties them when none are left', async () => {
    const seen = fakeFetch(() => [{ id: id(1) }])
    const b = new CloudBackend('https://p.supabase.co', 'k')
    await b.decideLearning(id(1), 'approve', undefined, { title: 'Name' })
    await b.decideLearning(id(1), 'approve', undefined, {})
    expect(seen.map((s) => JSON.parse(s.init.body as string).meta)).toEqual([{ title: 'Name' }, null])
  })

  it('approves and rejects through the decide route', async () => {
    const seen = fakeFetch(() => ({ ok: true }))
    const b = new SelfHostedBackend(server, 't')
    await b.decideLearning(id(1), 'approve', 'new text')
    await b.decideLearning(id(1), 'reject')
    expect(seen[0].url.pathname).toBe('/v1/learnings/decide')
    expect(JSON.parse(seen[0].init.body as string)).toEqual({ id: id(1), action: 'approve', text: 'new text' })
    expect(JSON.parse(seen[1].init.body as string)).toEqual({ id: id(1), action: 'reject' })
  })

  it('reads the history for a project, or the whole team page by page', async () => {
    const all = [1, 2, 3, 4, 5].map((n) => decision(n))
    const seen = fakeFetch((url) => (url.searchParams.get('all') ? all.filter((d) => d.id > (url.searchParams.get('after') ?? '')).slice(0, 2) : all.slice(0, 1)))
    const b = new SelfHostedBackend(server, 't')
    expect(await b.listDecisions('github.com/a/b&c=d', '2026-01-01T00:00:00Z')).toHaveLength(1)
    expect(seen[0].url.searchParams.get('repo')).toBe('github.com/a/b&c=d')
    expect(seen[0].url.searchParams.get('since')).toBe('2026-01-01T00:00:00Z')
    expect(await b.listDecisions('all')).toHaveLength(5)
    const stuck = fakeFetch(() => all.slice(0, 2)) // a server that ignores `after`
    expect(await b.listDecisions('all')).toHaveLength(2)
    expect(stuck.length).toBeLessThan(4)
  })

  it('adds an entry with POST', async () => {
    const seen = fakeFetch(() => ({ ok: true }))
    await new SelfHostedBackend(server, 't').addDecision(decision(1, { kind: 'decision' }))
    expect(seen[0].url.pathname).toBe('/v1/decisions')
    expect(JSON.parse(seen[0].init.body as string).kind).toBe('decision')
  })
})

describe('CloudBackend: suggested lessons and the history', () => {
  const cloud = () => new CloudBackend('https://p.supabase.co', 'k')

  it('sends a status only when there is one, so a project without the upgrade keeps working', async () => {
    const seen = fakeFetch(() => undefined)
    await cloud().addLearning(lesson(1))
    await cloud().addLearning(lesson(2, { status: 'suggested' }))
    expect('status' in JSON.parse(seen[0].init.body as string)).toBe(false)
    expect(JSON.parse(seen[1].init.body as string).status).toBe('suggested')
  })

  it('reads a null status as approved', async () => {
    fakeFetch((url) => (url.searchParams.get('id') ? [] : [{ id: id(1), repo: 'r', text: 't', author: 'a', session: 's', agent: 'claude', created_at: lesson(1).createdAt, status: null }, { id: id(2), repo: 'r', text: 't', author: 'a', session: 's', agent: 'claude', created_at: lesson(2).createdAt, status: 'suggested' }]))
    const rows = await cloud().listLearnings('all')
    expect(rows.map((l) => l.status)).toEqual([undefined, 'suggested'])
    expect('status' in rows[0]).toBe(false)
  })

  it('approves by clearing the status, rejects by setting it, and says when Supabase refused the change', async () => {
    let rows: unknown[] = [{}]
    const seen = fakeFetch(() => rows)
    await cloud().decideLearning(id(1), 'approve', 'edited')
    await cloud().decideLearning(id(1), 'reject')
    expect(seen[0].url.searchParams.get('id')).toBe(`eq.${id(1)}`)
    expect(seen[0].init.method).toBe('PATCH')
    expect(JSON.parse(seen[0].init.body as string)).toEqual({ status: null, text: 'edited' })
    expect(JSON.parse(seen[1].init.body as string)).toEqual({ status: 'rejected' })
    expect(seen[0].init.headers).toMatchObject({ prefer: 'return=representation' })
    rows = []
    await expect(cloud().decideLearning(id(1), 'reject')).rejects.toThrow(/upgrade SQL/)
  })

  it('maps history entries to the table, filters and pages them, and only ever inserts', async () => {
    const rows = [decision(1), decision(2, { kind: 'edited', before: 'old', session: 'sess' })].map((d) => ({ id: d.id, repo: d.repo, kind: d.kind, subject: d.subject, text: d.text, before_text: d.before ?? null, actor: d.actor, actor_type: d.by, agent: d.agent ?? null, session: d.session ?? null, created_at: d.at }))
    const seen = fakeFetch((url) => (url.searchParams.get('id') ? [] : rows))
    const out = await cloud().listDecisions('github.com/a/b&c=d', '2026-01-01T00:00:00Z')
    expect(out[1]).toMatchObject({ kind: 'edited', before: 'old', session: 'sess', by: 'agent', at: decision(2).at })
    expect('before' in out[0]).toBe(false)
    expect(seen[0].url.searchParams.get('repo')).toBe('eq.github.com/a/b&c=d')
    expect(seen[0].url.searchParams.get('created_at')).toBe('gte.2026-01-01T00:00:00Z')
    await cloud().listDecisions('all')
    await cloud().addDecision(decision(3, { before: 'b' }))
    const post = seen.at(-1)!
    expect(post.init.method).toBe('POST')
    expect(post.init.headers).toMatchObject({ prefer: 'resolution=ignore-duplicates' })
    expect(JSON.parse(post.init.body as string)).toMatchObject({ actor_type: 'agent', before_text: 'b' })
    expect(seen.some((s) => ['PATCH', 'DELETE', 'PUT'].includes(String(s.init.method)) && s.url.pathname.endsWith('/decisions'))).toBe(false)
  })
})
